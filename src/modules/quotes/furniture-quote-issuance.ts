import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { getTiming } from '../pricing/box-rental-calculations.js';
import {
  FULL_MOVING_QUOTE_ENGINE_VERSION,
  projectFullMovingQuoteOrder,
} from './full-moving-quote-facts.js';

import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DataSource, QueryFailedError } from 'typeorm';
import type { EntityManager } from 'typeorm';

import {
  AuditCorrelation,
  userAuditContext,
  assessmentSystemAuditContext,
} from '../../audit/audit-event.js';
import { AuditService } from '../../audit/audit.service.js';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { RoutingService } from '../../geography/services/routing.service.js';
import {
  FURNITURE_QUOTE_ISSUE_SCOPE,
  IdempotencyService,
} from '../../idempotency/idempotency.service.js';
import type { DemoAssessmentJob } from '../../orders/services/order-quote-reader.types.js';
import { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import { Optional } from '@nestjs/common';
import { OrderStatus } from '../../orders/enums/order-status.enum.js';
import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import { PricingService } from '../pricing/pricing.service.js';
import type {
  PricingCalculationInput,
  TaxCalculationInput,
} from '../pricing/pricing.service.js';
import { QuoteEntity } from './entities/quote.entity.js';
import { QuoteLineEntity } from './entities/quote-line.entity.js';
import {
  QUOTE_ISSUANCE_POLICY,
  QUOTE_ORDER_SOURCE,
} from './furniture-quote.contract.js';
import type {
  IssueFurnitureQuote,
  AssessmentQuoteOrderSource,
  QuoteIssuancePolicy,
  QuoteOrderFacts,
  CustomerQuoteFacts,
  QuoteOrderSource,
} from './furniture-quote.contract.js';
import {
  buildCustomerQuoteLines,
  customerQuoteTargets,
  type CustomerPricingResult,
} from './customer-quote-lines.js';
import {
  projectBoxQuoteOrder,
  collectCustomerQuoteRoutes,
  BOX_RENTAL_QUOTE_ENGINE_VERSION,
  BOX_MOVING_QUOTE_ENGINE_VERSION,
  type CustomerQuoteRoutes,
} from './box-quote-facts.js';
import {
  demoStorageTarget,
  type DemoStorageTarget,
} from './demo-storage-price.js';
import { QuoteStatus, QuoteType } from './quote.enums.js';

export const FURNITURE_QUOTE_ENGINE_VERSION = 'furniture-single-trip-v1';
export const FURNITURE_CONSULTATION_ENGINE_VERSION =
  'furniture-consultation-v1';

export function furnitureQuoteEngineVersion(
  tripFlow: QuoteOrderFacts['tripFlow'],
) {
  return tripFlow === 'CONSULTATION'
    ? FURNITURE_CONSULTATION_ENGINE_VERSION
    : FURNITURE_QUOTE_ENGINE_VERSION;
}
const maxInt = 2_147_483_647;
const noReplay = Symbol('rollback unused idempotency reservation');

interface IssuedFurnitureQuote {
  readonly quoteId: string;
  readonly quoteNo: number;
  readonly orderId: string;
  readonly baseOrderVersion: number;
  readonly quoteType: QuoteType.FINAL;
  readonly requestHash: string;
  readonly currencyCode: 'SYP';
  readonly subtotal: string;
  readonly taxTotal: string;
  readonly grandTotal: string;
  readonly expiresAt: string;
}

type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | { readonly [key: string]: Json };

function canonicalJson(value: Json): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value))
    return '[' + value.map(canonicalJson).join(',') + ']';
  return (
    '{' +
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(
        ([key, nested]: [string, Json]) =>
          JSON.stringify(key) + ':' + canonicalJson(nested),
      )
      .join(',') +
    '}'
  );
}

export function projectFurnitureQuoteOrder(
  order: QuoteOrderFacts,
  command: Pick<IssueFurnitureQuote, 'orderId' | 'expectedVersion'>,
) {
  if (
    order.orderId !== command.orderId ||
    typeof order.customerId !== 'string' ||
    !isUUID(order.customerId)
  ) {
    throw new BusinessException(
      'QUOTE_ORDER_INVALID',
      'The authorized order identity is invalid',
      HttpStatus.FORBIDDEN,
    );
  }
  if (order.version !== command.expectedVersion) {
    throw new BusinessException(
      'ORDER_VERSION_CONFLICT',
      'The order changed before quote issuance',
      HttpStatus.CONFLICT,
    );
  }
  if (
    order.status !== OrderStatus.DRAFT &&
    order.status !== OrderStatus.AWAITING_INSPECTION &&
    order.status !== OrderStatus.AWAITING_APPROVAL
  ) {
    throw new BusinessException(
      'ORDER_NOT_QUOTABLE',
      'The order is not in an issuable state',
      HttpStatus.CONFLICT,
    );
  }
  if (!order.submissionReady) {
    throw new BusinessException(
      'QUOTE_ORDER_NOT_READY',
      'The order is not ready for quote issuance',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  const consultation = order.tripFlow === 'CONSULTATION';
  const count = order.approvedTripCount;
  const assessmentVersion = order.assessmentRequestVersion;
  const validConsultation =
    consultation &&
    count !== undefined &&
    Number.isSafeInteger(count) &&
    count > 0 &&
    count <= maxInt &&
    assessmentVersion !== undefined &&
    Number.isInteger(assessmentVersion) &&
    assessmentVersion > 0 &&
    ((order.status === OrderStatus.AWAITING_INSPECTION &&
      assessmentVersion === order.version) ||
      (order.status === OrderStatus.AWAITING_APPROVAL &&
        assessmentVersion < order.version));
  const validSingle =
    order.tripFlow === 'SINGLE_TRIP' &&
    order.status !== OrderStatus.AWAITING_INSPECTION &&
    count === undefined &&
    assessmentVersion === undefined;
  if (
    order.serviceSlug !== ServiceSlug.FURNITURE_MOVING ||
    !(validSingle || validConsultation) ||
    order.hasAdditionalServices
  ) {
    throw new BusinessException(
      'QUOTE_FLOW_UNSUPPORTED',
      'Only Furniture Moving with a valid trip plan and without add-ons is supported',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }

  const stop = ({
    stopId,
    latitude,
    longitude,
    floorNo,
    elevatorType,
  }: QuoteOrderFacts['origin']) => ({
    stopId,
    latitude,
    longitude,
    floorNo,
    elevatorType,
  });
  return {
    schema_version: 1,
    order_id: order.orderId,
    base_order_version: order.version,
    service_id: order.serviceId,
    service_slug: ServiceSlug.FURNITURE_MOVING,
    ...(validConsultation
      ? {
          trip_flow: 'CONSULTATION' as const,
          approved_trip_count: count!,
          assessment_request_version: assessmentVersion!,
        }
      : { trip_flow: 'SINGLE_TRIP' as const }),
    origin: stop(order.origin),
    destination: stop(order.destination),
    moving_window: {
      start_at: order.movingWindow.startAt,
      end_at: order.movingWindow.endAt,
    },
  };
}

export function projectCustomerQuoteOrder(
  order: CustomerQuoteFacts,
  command: Pick<IssueFurnitureQuote, 'orderId' | 'expectedVersion'>,
) {
  const base =
    order.serviceSlug === ServiceSlug.FURNITURE_MOVING
      ? projectFurnitureQuoteOrder(order, command)
      : order.serviceSlug === ServiceSlug.FULL_MOVING
        ? projectFullMovingQuoteOrder(order, command)
        : projectBoxQuoteOrder(order, command);
  return {
    ...base,
    ...(order.storage ? { storage: { ...order.storage } } : {}),
  };
}
export function customerQuoteEngineVersion(order: CustomerQuoteFacts) {
  if (order.serviceSlug === ServiceSlug.FURNITURE_MOVING)
    return furnitureQuoteEngineVersion(order.tripFlow);
  if (order.serviceSlug === ServiceSlug.FULL_MOVING)
    return FULL_MOVING_QUOTE_ENGINE_VERSION;
  return order.serviceSlug === ServiceSlug.BOX_RENTAL
    ? BOX_RENTAL_QUOTE_ENGINE_VERSION
    : BOX_MOVING_QUOTE_ENGINE_VERSION;
}
type CustomerSnapshot = ReturnType<typeof projectCustomerQuoteOrder>;
export function furnitureRequestHash(snapshot: CustomerSnapshot): string {
  return createHash('sha256')
    .update(canonicalJson(snapshot), 'utf8')
    .digest('hex');
}

@Injectable()
export class FurnitureQuoteIssuance {
  constructor(
    private readonly source: DataSource,
    @Inject(QUOTE_ORDER_SOURCE) private readonly orders: QuoteOrderSource,
    private readonly routing: RoutingService,
    private readonly pricing: PricingService,
    @Inject(QUOTE_ISSUANCE_POLICY) private readonly policy: QuoteIssuancePolicy,
    private readonly audit: AuditService,
    private readonly idempotency: IdempotencyService,
    @Optional() private readonly demo?: DemoCustomerFlowPolicy,
  ) {}

  async issue(command: IssueFurnitureQuote): Promise<IssuedFurnitureQuote> {
    if (
      !isUUID(command.orderId) ||
      !Number.isInteger(command.expectedVersion) ||
      command.expectedVersion < 1 ||
      command.expectedVersion > maxInt ||
      !isUUID(command.requestId, '4')
    ) {
      throw new BusinessException(
        'QUOTE_INPUT_INVALID',
        'Order ID, request ID and expected version are required',
        HttpStatus.BAD_REQUEST,
      );
    }
    const normalized = { ...command, orderId: command.orderId.toLowerCase() };
    const idempotentRequest = this.idempotency.identify(
      command.identity.auth0Id,
      FURNITURE_QUOTE_ISSUE_SCOPE,
      command.idempotencyKey,
      [normalized.orderId, String(command.expectedVersion)],
    );
    // Same-key retries can replay even after order changes or a route outage.
    // Roll back a new reservation immediately so no transaction spans routing.
    let authorizedCustomerId: string | undefined;
    try {
      return await this.source.transaction(async (manager) => {
        const { replay, customerId } = await this.begin(
          manager,
          idempotentRequest,
          normalized,
        );
        authorizedCustomerId = customerId;
        if (!replay) throw noReplay;
        return replay;
      });
    } catch (error) {
      if (error !== noReplay) throw error;
    }

    // A new issuance must validate current facts; a valid replay returned
    // above must not depend on today's editable state, coverage or routing.
    const ready = await this.orders.readIssuable(normalized);
    if (ready.customerId !== authorizedCustomerId) {
      throw new BusinessException(
        'QUOTE_ORDER_INVALID',
        'The authorized order identity changed',
        HttpStatus.FORBIDDEN,
      );
    }
    if (ready.status === OrderStatus.AWAITING_INSPECTION) {
      throw new BusinessException(
        'ASSESSMENT_REQUIRED',
        'An approved inspection report is required before final pricing.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    if (
      ready.serviceSlug !== ServiceSlug.FURNITURE_MOVING &&
      !this.demo?.isEnabled()
    ) {
      throw new BusinessException(
        'QUOTE_FLOW_UNSUPPORTED',
        'Automatic quote issuance is unavailable.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    demoStorageTarget(ready.storage, this.demo?.isEnabled() === true);
    const orderSnapshot = projectCustomerQuoteOrder(ready, normalized);
    const hash = furnitureRequestHash(orderSnapshot);
    const route = await collectCustomerQuoteRoutes(ready, this.routing);

    try {
      return await this.source.transaction(
        'REPEATABLE READ',
        async (manager) => {
          const { record, replay, customerId } = await this.begin(
            manager,
            idempotentRequest,
            normalized,
          );
          if (replay) return replay;

          const locked = await this.orders.lockIssuable(normalized, manager);
          const snapshot = projectCustomerQuoteOrder(locked, normalized);
          if (
            locked.customerId !== customerId ||
            locked.customerId !== ready.customerId ||
            locked.status !== ready.status ||
            furnitureRequestHash(snapshot) !== hash
          ) {
            throw new BusinessException(
              'ORDER_VERSION_CONFLICT',
              'Order facts changed while routing',
              HttpStatus.CONFLICT,
            );
          }

          const result = await this.persistPricedOffer(
            manager,
            locked,
            snapshot,
            route,
            { requestId: normalized.requestId },
            () => this.orders.markIssued(normalized, manager),
          );
          await this.idempotency.complete(
            manager,
            record.id,
            locked.customerId,
            HttpStatus.CREATED,
            result,
          );
          return result;
        },
      );
    } catch (error) {
      if (error instanceof QueryFailedError) {
        const { code, constraint } = error.driverError as {
          code?: string;
          constraint?: string;
        };
        if (
          code === '40001' ||
          code === '40P01' ||
          (code === '23505' &&
            (constraint === 'UQ_quotes_order_no' ||
              constraint === 'UQ_quotes_active_order'))
        ) {
          throw new BusinessException(
            'QUOTE_ISSUANCE_CONFLICT',
            'Quote issuance changed concurrently. Retry with the same key.',
            HttpStatus.CONFLICT,
          );
        }
      }
      throw error;
    }
  }

  /** Called only by the internal development worker, never by a customer HTTP command. */
  async issueAssessmentQuote(
    job: DemoAssessmentJob,
    orders: AssessmentQuoteOrderSource,
  ): Promise<IssuedFurnitureQuote> {
    if (!this.demo?.isEnabled()) {
      throw new BusinessException(
        'ASSESSMENT_UNAVAILABLE',
        'Inspection requests are unavailable.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    const ready = await orders.readDemoAssessment(job);
    if (
      ready.status !== OrderStatus.AWAITING_INSPECTION ||
      ready.tripFlow !== 'CONSULTATION' ||
      ready.customerId !== job.customerId
    ) {
      throw new BusinessException(
        'ASSESSMENT_NOT_PENDING',
        'No pending inspection is ready.',
        HttpStatus.CONFLICT,
      );
    }
    const first = projectCustomerQuoteOrder(ready, job);
    const hash = furnitureRequestHash(first);
    const route = await this.routing.getRoute(ready.origin, ready.destination);
    const operationId = randomUUID();
    // An order lock and the version-bound REQUESTED marker are the durable
    // deduplication boundary. No fake customer identity or idempotency key.
    return this.source.transaction('REPEATABLE READ', async (manager) => {
      const locked = await orders.lockDemoAssessment(job, manager);
      const snapshot = projectCustomerQuoteOrder(locked, job);
      if (
        locked.customerId !== job.customerId ||
        locked.status !== OrderStatus.AWAITING_INSPECTION ||
        locked.tripFlow !== 'CONSULTATION' ||
        furnitureRequestHash(snapshot) !== hash
      ) {
        throw new BusinessException(
          'ORDER_VERSION_CONFLICT',
          'Order facts changed while routing',
          HttpStatus.CONFLICT,
        );
      }
      return this.persistPricedOffer(
        manager,
        locked,
        snapshot,
        route,
        { operationId },
        () => orders.markDemoAssessmentIssued(job, operationId, manager),
      );
    });
  }

  private async persistPricedOffer(
    manager: EntityManager,
    locked: CustomerQuoteFacts,
    snapshot: CustomerSnapshot,
    route: CustomerQuoteRoutes,
    attribution: { requestId: string } | { operationId: string },
    markIssued: () => Promise<number>,
  ): Promise<IssuedFurnitureQuote> {
    const [{ asOf }]: { asOf: Date }[] = await manager.query(
      'SELECT clock_timestamp() AS "asOf"',
    );
    const { priced, targets, tax, expiresAt, storage } =
      await this.calculateOffer(snapshot, route, asOf, manager);
    const issuedVersion =
      locked.status === OrderStatus.AWAITING_APPROVAL
        ? locked.version
        : locked.version + 1;
    if (issuedVersion > maxInt) {
      throw new BusinessException(
        'ORDER_VERSION_EXHAUSTED',
        'Order version is exhausted',
        HttpStatus.CONFLICT,
      );
    }
    const issuedSnapshot = { ...snapshot, base_order_version: issuedVersion };
    const result = await this.persist(
      manager,
      { ...locked, version: issuedVersion },
      issuedSnapshot,
      furnitureRequestHash(issuedSnapshot),
      asOf,
      expiresAt,
      priced,
      targets,
      tax,
      attribution,
      storage,
    );
    if ((await markIssued()) !== issuedVersion) {
      throw new BusinessException(
        'ORDER_VERSION_CONFLICT',
        'Issued quote and order version differ',
        HttpStatus.CONFLICT,
      );
    }
    return result;
  }

  /** Shared authoritative calculation for issuance and acceptance; no network I/O. */
  async calculateOffer(
    snapshot: CustomerSnapshot,
    route: CustomerQuoteRoutes,
    asOf: Date,
    manager: EntityManager,
  ): Promise<{
    priced: CustomerPricingResult;
    targets: ReturnType<typeof customerQuoteTargets>;
    tax: Parameters<typeof buildCustomerQuoteLines>[3];
    expiresAt: Date;
    storage?: DemoStorageTarget;
  }> {
    const storage = demoStorageTarget(
      snapshot.storage,
      this.demo?.isEnabled() === true,
    );
    let input: PricingCalculationInput;
    if (
      snapshot.service_slug === ServiceSlug.FURNITURE_MOVING &&
      'distanceMeters' in route
    ) {
      input = {
        asOf,
        serviceSlug: snapshot.service_slug,
        serviceId: snapshot.service_id,
        facts: {
          trips:
            snapshot.trip_flow === 'CONSULTATION'
              ? {
                  flow: 'CONSULTATION',
                  approvedCount: snapshot.approved_trip_count,
                }
              : { flow: 'SINGLE_TRIP', count: 1 },
          route,
          origin: snapshot.origin,
          destination: snapshot.destination,
        },
      };
    } else if (
      snapshot.service_slug === ServiceSlug.FULL_MOVING &&
      'distanceMeters' in route &&
      this.demo?.isEnabled()
    ) {
      const days = snapshot.rental
        ? getTiming({
            mode: 'ESTIMATE',
            plannedDeliveryStart: new Date(
              snapshot.rental.delivery_window.startAt,
            ),
            agreedReturnWindowEnd: new Date(
              snapshot.rental.return_window.endAt,
            ),
          }).billableDays
        : 0;
      input = {
        asOf,
        serviceSlug: snapshot.service_slug,
        serviceId: snapshot.service_id,
        facts: {
          packageId: snapshot.package.id,
          boxQuantity: snapshot.package.includedBoxes,
          billableRentalDays: days,
          approvedTripCount: snapshot.package.includedTrips,
          route,
          origin: snapshot.origin,
          destination: snapshot.destination,
          selectedComponents: snapshot.selected_components,
          depositApplicability: snapshot.deposit_applicability,
        },
      };
    } else if (
      snapshot.service_slug !== ServiceSlug.FURNITURE_MOVING &&
      snapshot.service_slug !== ServiceSlug.FULL_MOVING &&
      'delivery' in route &&
      this.demo?.isEnabled()
    ) {
      const timing = {
        mode: 'ESTIMATE' as const,
        plannedDeliveryStart: new Date(snapshot.delivery_window.startAt),
        agreedReturnWindowEnd: new Date(snapshot.return_window.endAt),
      };
      if (snapshot.service_slug === ServiceSlug.BOX_RENTAL) {
        input = {
          asOf,
          serviceSlug: snapshot.service_slug,
          serviceId: snapshot.service_id,
          facts: {
            boxQuantity: snapshot.box_quantity,
            timing,
            routes: { delivery: route.delivery, return: route.return },
          },
        };
      } else if (route.moving && 'safe_vehicle_capacity' in snapshot) {
        input = {
          asOf,
          serviceSlug: snapshot.service_slug,
          serviceId: snapshot.service_id,
          facts: {
            boxQuantity: snapshot.box_quantity,
            timing,
            safeVehicleCapacity: snapshot.safe_vehicle_capacity,
            packingByCompany: snapshot.packing_by_company,
            routes: {
              delivery: route.delivery,
              return: route.return,
              moving: route.moving,
            },
          },
        };
      } else
        throw new BusinessException(
          'QUOTE_PRICING_MISMATCH',
          'Missing rental moving route.',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
    } else
      throw new BusinessException(
        'QUOTE_PRICING_MISMATCH',
        'Missing quote route or unsupported flow.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    const priced = await this.pricing.calculate(input, manager);
    if (priced.serviceSlug !== snapshot.service_slug) {
      throw new BusinessException(
        'QUOTE_PRICING_MISMATCH',
        'Unexpected Pricing calculation result',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    if (
      snapshot.service_slug === ServiceSlug.FULL_MOVING &&
      (priced.serviceSlug !== ServiceSlug.FULL_MOVING ||
        !isDeepStrictEqual(priced.breakdown.package, snapshot.package))
    ) {
      throw new BusinessException(
        'QUOTE_REQUEST_CHANGED',
        'The package changed. Request a new quote.',
        HttpStatus.CONFLICT,
      );
    }
    const targets = customerQuoteTargets(priced);
    const taxTargets = storage ? [...targets, storage] : targets;
    const policy = await this.policy.resolve(
      {
        serviceId: snapshot.service_id,
        asOf,
        chargeKinds: taxTargets.map(({ charge }) => charge.kind),
      },
      manager,
    );
    if (
      policy?.rounding !== 'DEVELOPMENT_HALF_UP' ||
      !(policy.expiresAt instanceof Date) ||
      !Number.isFinite(policy.expiresAt.getTime()) ||
      policy.expiresAt <= asOf
    ) {
      throw new BusinessException(
        'QUOTE_POLICY_REQUIRED',
        'Approved quote expiry and rounding policy are required',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const taxLines = taxTargets.map(
      ({ id, charge }): TaxCalculationInput['lines'][number] => {
        const treatment = policy.taxByChargeKind?.[charge.kind];

        if (!treatment || treatment.classification === 'UNKNOWN') {
          throw new BusinessException(
            'QUOTE_TAX_POLICY_REQUIRED',
            'Finance-approved tax treatment is required for charge ' +
              charge.kind,
            HttpStatus.UNPROCESSABLE_ENTITY,
            [{ chargeKind: charge.kind }],
          );
        }

        if (treatment.classification === 'TAXABLE') {
          if (
            typeof treatment.taxCode !== 'string' ||
            !treatment.taxCode.trim() ||
            treatment.taxCode.length > 50
          ) {
            throw new BusinessException(
              'QUOTE_TAX_POLICY_INVALID',
              'A valid approved tax code is required for charge ' + charge.kind,
              HttpStatus.UNPROCESSABLE_ENTITY,
              [{ chargeKind: charge.kind }],
            );
          }

          return {
            targetLineId: id,
            kind: 'SERVICE',
            classification: 'TAXABLE',
            taxCode: treatment.taxCode,
            adjustedTaxableBase: charge.exactAmount,
          };
        }

        if (treatment.classification === 'NON_TAXABLE') {
          return {
            targetLineId: id,
            kind: 'SERVICE',
            classification: 'NON_TAXABLE',
          };
        }

        throw new BusinessException(
          'QUOTE_TAX_POLICY_INVALID',
          'The tax treatment is not recognized for charge ' + charge.kind,
          HttpStatus.UNPROCESSABLE_ENTITY,
          [{ chargeKind: charge.kind }],
        );
      },
    );
    const tax = await this.pricing.calculateTax(
      { currencyCode: 'SYP', asOf, lines: taxLines },
      manager,
    );
    return { priced, targets, tax, expiresAt: policy.expiresAt, storage };
  }

  private async begin(
    manager: EntityManager,
    request: ReturnType<IdempotencyService['identify']>,
    command: IssueFurnitureQuote,
  ) {
    const { orderId, customerId } = await this.orders.readOwned(
      command.orderId,
      command.identity,
      manager,
    );
    if (orderId !== command.orderId || !isUUID(customerId)) {
      throw new BusinessException(
        'QUOTE_ORDER_INVALID',
        'The authorized order identity is invalid',
        HttpStatus.FORBIDDEN,
      );
    }
    const record = await this.idempotency.begin(manager, request);
    this.idempotency.assertMatchingRequest(record, request);
    const stored = this.idempotency.response<IssuedFurnitureQuote>(record);
    if (
      stored &&
      (record.userId !== customerId || stored.status !== HttpStatus.CREATED)
    ) {
      throw new BusinessException(
        'QUOTE_REPLAY_INVALID',
        'The stored quote response cannot be replayed',
        HttpStatus.CONFLICT,
      );
    }
    return { record, replay: stored?.body, customerId };
  }

  private async persist(
    manager: EntityManager,
    order: CustomerQuoteFacts,
    snapshot: CustomerSnapshot,
    hash: string,
    asOf: Date,
    expiresAt: Date,
    priced: Parameters<typeof buildCustomerQuoteLines>[1],
    targets: Parameters<typeof buildCustomerQuoteLines>[2],
    tax: Parameters<typeof buildCustomerQuoteLines>[3],
    attribution: { requestId: string } | { operationId: string },
    storage?: DemoStorageTarget,
  ): Promise<IssuedFurnitureQuote> {
    const quoteId = randomUUID();
    const {
      lines,
      subtotal,
      taxTotal,
      serviceTotal,
      depositTotal,
      grandTotal,
    } = buildCustomerQuoteLines(quoteId, priced, targets, tax, storage);
    const quotes = manager.getRepository(QuoteEntity);
    const last = await quotes.findOne({
      where: { orderId: order.orderId },
      order: { quoteNo: 'DESC' },
    });
    const quoteNo = (last?.quoteNo ?? 0) + 1;
    if (quoteNo > maxInt) {
      throw new BusinessException(
        'QUOTE_NUMBER_EXHAUSTED',
        'No further quote numbers are available',
        HttpStatus.CONFLICT,
      );
    }
    const active = await quotes.findOneBy({
      orderId: order.orderId,
      status: QuoteStatus.ACTIVE,
    });
    const previousStatus = active
      ? active.expiresAt <= asOf
        ? QuoteStatus.EXPIRED
        : QuoteStatus.SUPERSEDED
      : null;
    if (active && previousStatus) {
      const updated = await quotes.update(
        { id: active.id, status: QuoteStatus.ACTIVE },
        { status: previousStatus },
      );
      if (updated.affected !== 1) {
        throw new BusinessException(
          'QUOTE_ISSUANCE_CONFLICT',
          'The active quote changed concurrently',
          HttpStatus.CONFLICT,
        );
      }
    }

    await quotes.insert({
      id: quoteId,
      orderId: order.orderId,
      quoteNo,
      serviceId: order.serviceId,
      packageId:
        order.serviceSlug === ServiceSlug.FULL_MOVING ? order.package.id : null,
      baseOrderVersion: order.version,
      quoteType: QuoteType.FINAL,
      status: QuoteStatus.ACTIVE,
      requestSnapshot: snapshot,
      requestHash: hash,
      packageSnapshot:
        order.serviceSlug === ServiceSlug.FULL_MOVING
          ? { schema_version: 1, ...order.package }
          : null,
      componentsSnapshot: {
        schema_version: 1,
        ...(storage ? { storage_terms: storage.terms } : {}),
        ...(priced.serviceSlug === ServiceSlug.FULL_MOVING
          ? {
              package_components: priced.breakdown.components.map(
                (component) => ({ ...component }),
              ),
            }
          : {}),
        selections:
          order.serviceSlug === ServiceSlug.FULL_MOVING
            ? [...order.selectedComponents]
            : order.serviceSlug === ServiceSlug.BOX_RENTAL_MOVING &&
                order.packingByCompany
              ? ['PACKING']
              : [],
      },
      pricingEngineVersion: customerQuoteEngineVersion(order),
      currencyCode: 'SYP',
      subtotal,
      surchargeTotal: '0.0000',
      discountTotal: '0.0000',
      taxTotal,
      serviceTotal,
      depositTotal,
      grandTotal,
      expiresAt,
    });
    // Quote and all its lines must be inserted in the same transaction.
    await manager.insert(QuoteLineEntity, lines);

    const result = {
      quoteId,
      quoteNo,
      orderId: order.orderId,
      baseOrderVersion: order.version,
      quoteType: QuoteType.FINAL,
      requestHash: hash,
      currencyCode: 'SYP',
      subtotal,
      taxTotal,
      grandTotal,
      expiresAt: expiresAt.toISOString(),
    } as const;
    const payload = {
      eventCategory: 'BUSINESS',
      entityType: 'quote',
      entityId: quoteId,
      ...(active && {
        beforeValue: { quoteId: active.id, status: active.status },
      }),
      afterValue: { ...result, previousQuoteStatus: previousStatus },
    } as const;
    if ('operationId' in attribution) {
      await this.audit.append(manager, {
        ...payload,
        ...assessmentSystemAuditContext(attribution.operationId),
        action: 'QUOTE_ISSUED_FROM_ASSESSMENT',
      });
    } else {
      await this.audit.append(manager, {
        ...payload,
        ...userAuditContext(
          order.customerId,
          AuditCorrelation.fromTrustedRequestId(attribution.requestId),
        ),
        action: 'QUOTE_ISSUED',
      });
    }
    return result;
  }
}
