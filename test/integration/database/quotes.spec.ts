import { randomUUID } from 'node:crypto';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getDataSourceToken, TypeOrmModule } from '@nestjs/typeorm';
import type {
  DataSource,
  EntityManager,
  QueryDeepPartialEntity,
} from 'typeorm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AuditService } from '../../../project/src/audit/audit.service.js';
import { AuditLogEntity } from '../../../project/src/audit/audit-log.entity.js';
import type { JwtIdentity } from '../../../project/src/auth/jwt-identity.interface.js';
import { ElevatorType } from '../../../project/src/geography/constants/address.enums.js';
import { RoutingService } from '../../../project/src/geography/services/routing.service.js';
import { IdempotencyService } from '../../../project/src/idempotency/idempotency.service.js';
import { RedisService } from '../../../project/src/redis/redis.service.js';
import { seedDevelopmentPricing } from '../../../project/src/database/seeds/pricing-development.seed.js';
import { PricingModule } from '../../../project/src/pricing/pricing.module.js';
import { PricingService } from '../../../project/src/pricing/pricing.service.js';
import { FurnitureQuoteIssuance } from '../../../project/src/quotes/furniture-quote-issuance.js';
import type {
  QuoteIssuancePolicy,
  QuoteOrderFacts,
  QuoteOrderSource,
  QuoteTaxTreatment,
} from '../../../project/src/quotes/furniture-quote.contract.js';
import { seedPackages } from '../../../project/src/database/seeds/packages.seed.js';
import { seedServices } from '../../../project/src/database/seeds/services.seed.js';
import { Package } from '../../../project/src/catalog/entities/package.entity.js';
import { Service } from '../../../project/src/catalog/entities/service.entity.js';
import { PriceRate } from '../../../project/src/pricing/entities/price-rate.entity.js';
import { TaxRate } from '../../../project/src/pricing/entities/tax-rate.entity.js';
import { QuoteEntity } from '../../../project/src/quotes/entities/quote.entity.js';
import { QuoteLineEntity } from '../../../project/src/quotes/entities/quote-line.entity.js';
import {
  QuoteLineSource,
  QuoteLineType,
  QuoteStatus,
  QuoteType,
} from '../../../project/src/quotes/quote.enums.js';
import { OrderStatusHistoryEntity } from '../../../project/src/orders/entities/order-status-history.entity.js';
import { OrdersService } from '../../../project/src/orders/services/orders.service.js';
import { OrdersAuditAdapter } from '../../../project/src/orders/adapters/audit.adapter.js';
import type { UsersService } from '../../../project/src/users/users.service.js';
import type { RolesService } from '../../../project/src/roles/roles.service.js';
import { PermissionScope } from '../../../project/src/roles/permission-scope.enum.js';
import { UserStatus } from '../../../project/src/users/user-status.enum.js';
import { OrderEntity } from '../../../project/src/orders/entities/order.entity.js';
import { OrderStatus } from '../../../project/src/orders/enums/order-status.enum.js';
import { RoleCode } from '../../../project/src/roles/role-code.enum.js';
import { RoleEntity } from '../../../project/src/roles/role.entity.js';
import { UserEntity } from '../../../project/src/users/user.entity.js';
import {
  migrateTestDatabase,
  removeExpirationIndexFromFixture,
} from '../../support/postgres.js';

type QuoteInsert = QueryDeepPartialEntity<QuoteEntity>;
type QuoteLineInsert = QueryDeepPartialEntity<QuoteLineEntity> &
  Pick<QuoteLineEntity, 'id' | 'quoteId'>;

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'Quotes persistence (PostgreSQL)',
  () => {
    let db: DataSource;
    let customerId: string;
    let otherCustomerId: string;
    let serviceId: number;
    let packageId: number;
    let priceRateId: string;
    let taxRateId: string;

    beforeAll(async () => {
      ({ db } = await migrateTestDatabase('min_ela_quotes_test'));
      const role = await db.manager.findOneByOrFail(RoleEntity, {
        code: RoleCode.CUSTOMER,
      });
      const createCustomer = (suffix: string) =>
        db.manager.save(UserEntity, {
          auth0Id: 'auth0|quote-fixture-' + suffix,
          email: suffix + '@example.test',
          phone: '+96394000000' + suffix,
          firstName: 'Quote',
          lastName: 'Fixture',
          roleId: role.id,
        });
      customerId = (await createCustomer('1')).id;
      otherCustomerId = (await createCustomer('2')).id;
      await db.transaction(async (manager) => {
        await seedServices(manager);
        await seedPackages(manager);
      });
      serviceId = (
        await db.manager.findOneByOrFail(Service, { slug: 'furniture-moving' })
      ).id;
      packageId = (
        await db.manager.findOneByOrFail(Package, { code: 'HOME_SMALL' })
      ).id;
      priceRateId = (
        await db.manager.save(PriceRate, {
          rateType: 'BOX_DEPOSIT',
          amount: '2.0000',
          currencyCode: 'SYP',
          pricingUnit: 'PER_UNIT',
          effectiveFrom: new Date('2025-01-01T00:00:00Z'),
        })
      ).id;
      taxRateId = (
        await db.manager.save(TaxRate, {
          code: 'QUOTE_TEST_ONLY',
          name: 'Isolated test fixture',
          ratePercent: '5.0000',
          effectiveFrom: new Date('2025-01-01T00:00:00Z'),
        })
      ).id;
    });

    afterAll(async () => {
      if (db?.isInitialized) await db.destroy();
    });

    let orderNo = 0;
    async function order() {
      orderNo += 1;
      return (
        await db.manager.save(OrderEntity, {
          orderNumber: 'ORD-' + orderNo,
          serviceId,
          customerId,
          createdBy: customerId,
          // Orders permits several historical orders for a customer and service.
          status: OrderStatus.AWAITING_APPROVAL,
        })
      ).id;
    }

    function quoteFields(
      orderId: string,
      patch: QuoteInsert = {},
    ): QuoteInsert {
      return {
        id: randomUUID(),
        orderId,
        quoteNo: 1,
        serviceId,
        baseOrderVersion: 1,
        quoteType: QuoteType.FINAL,
        requestSnapshot: { schemaVersion: 1 },
        requestHash: 'a'.repeat(64),
        componentsSnapshot: { schemaVersion: 1 },
        pricingEngineVersion: 'quote-schema-test',
        currencyCode: 'SYP',
        subtotal: '10.1234',
        surchargeTotal: '0',
        discountTotal: '0',
        taxTotal: '0',
        serviceTotal: '10.1234',
        depositTotal: '0',
        grandTotal: '10.1234',
        expiresAt: new Date('2099-01-01T00:00:00Z'),
        ...patch,
      };
    }

    function baseLine(
      quoteId: string,
      patch: Omit<
        QueryDeepPartialEntity<QuoteLineEntity>,
        'id' | 'quoteId'
      > = {},
    ): QuoteLineInsert {
      return {
        id: randomUUID(),
        quoteId,
        lineNo: 1,
        lineType: QuoteLineType.BASE,
        sourceType: QuoteLineSource.CODE,
        rateType: null,
        priceRateId: null,
        taxRateId: null,
        targetLineId: null,
        pricingUnit: 'FIXED',
        quantity: '1',
        unitPrice: '10.1234',
        lineTotal: '10.1234',
        descriptionSnapshot: 'Base charge',
        calculationSnapshot: { formula: 'isolated-test' },
        ...patch,
      };
    }

    async function insertQuote(
      manager: EntityManager,
      orderId: string,
      patch: QuoteInsert = {},
    ) {
      const quoteId = randomUUID();
      await manager.insert(
        QuoteEntity,
        quoteFields(orderId, { ...patch, id: quoteId }),
      );
      return quoteId;
    }

    async function issue(orderId: string, patch?: QuoteInsert) {
      return db.transaction(async (manager) => {
        const quoteId = await insertQuote(manager, orderId, patch);
        await manager.insert(QuoteLineEntity, baseLine(quoteId));
        return quoteId;
      });
    }

    function accept(id: string, by = customerId) {
      return db.manager.update(QuoteEntity, id, {
        status: QuoteStatus.ACCEPTED,
        acceptedBy: by,
        acceptedAt: () => 'statement_timestamp()',
        acceptanceSnapshot: { consent: true, commercial_hash: 'b'.repeat(64) },
      });
    }

    it('hydrates snapshots, exact totals and rate/tax provenance from an atomic issuance', async () => {
      const orderId = await order();
      const id = await db.transaction(async (manager) => {
        const quoteId = await insertQuote(manager, orderId, {
          surchargeTotal: '1.0000',
          discountTotal: '0.5000',
          taxTotal: '0.5312',
          serviceTotal: '11.1546',
          depositTotal: '2.0000',
          grandTotal: '13.1546',
        });
        const base = baseLine(quoteId);
        await manager.insert(QuoteLineEntity, base);
        await manager.insert(QuoteLineEntity, [
          baseLine(quoteId, {
            lineNo: 2,
            lineType: QuoteLineType.SURCHARGE,
            targetLineId: base.id,
            lineTotal: '1',
          }),
          baseLine(quoteId, {
            lineNo: 3,
            lineType: QuoteLineType.DISCOUNT,
            targetLineId: base.id,
            lineTotal: '0.5',
          }),
          baseLine(quoteId, {
            lineNo: 4,
            lineType: QuoteLineType.TAX,
            sourceType: QuoteLineSource.TAX,
            taxRateId,
            targetLineId: base.id,
            lineTotal: '0.5312',
          }),
          baseLine(quoteId, {
            lineNo: 5,
            lineType: QuoteLineType.DEPOSIT,
            sourceType: QuoteLineSource.RATE,
            priceRateId,
            rateType: 'BOX_DEPOSIT',
            lineTotal: '2',
          }),
        ]);
        return quoteId;
      });
      const quote = await db.manager.findOneByOrFail(QuoteEntity, { id });
      expect(quote).toMatchObject({
        subtotal: '10.1234',
        serviceTotal: '11.1546',
        depositTotal: '2.0000',
        grandTotal: '13.1546',
        requestSnapshot: { schemaVersion: 1 },
        currencyCode: 'SYP',
      });
      const lines = await db.manager.find(QuoteLineEntity, {
        where: { quoteId: id },
        order: { lineNo: 'ASC' },
      });
      expect(lines[3]).toMatchObject({
        taxRateId,
        targetLineId: lines[0].id,
        lineTotal: '0.5312',
      });
      expect(lines[4]).toMatchObject({
        priceRateId,
        rateType: 'BOX_DEPOSIT',
        lineTotal: '2.0000',
      });
      await expect(
        db.manager.delete(PriceRate, priceRateId),
      ).rejects.toMatchObject({ constraint: 'FK_quote_lines_price_rate' });
      await expect(db.manager.delete(TaxRate, taxRateId)).rejects.toMatchObject(
        { constraint: 'FK_quote_lines_tax_rate' },
      );
    });

    it('enforces order quote number, one ACTIVE quote and package ownership', async () => {
      const orderId = await order();
      const first = await issue(orderId);
      await expect(issue(orderId, { quoteNo: 2 })).rejects.toMatchObject({
        constraint: 'UQ_quotes_active_order',
      });
      await db.manager.update(QuoteEntity, first, {
        status: QuoteStatus.SUPERSEDED,
      });
      await expect(issue(orderId)).rejects.toMatchObject({
        constraint: 'UQ_quotes_order_no',
      });
      await expect(
        issue(orderId, { quoteNo: 2, packageId }),
      ).rejects.toMatchObject({ constraint: 'FK_quotes_package_service' });
      await expect(issue(orderId, { quoteNo: 2 })).resolves.toEqual(
        expect.any(String),
      );
    });

    it('enforces same-order accepted references, owner acceptance and immutable terminal history', async () => {
      const orderId = await order();
      const anotherOrder = await order();
      const id = await issue(orderId);
      await expect(
        db.manager.update(OrderEntity, orderId, { acceptedQuoteId: id }),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(accept(id, otherCustomerId)).rejects.toMatchObject({
        code: '23514',
      });
      await accept(id);
      await expect(
        db.manager.update(OrderEntity, anotherOrder, { acceptedQuoteId: id }),
      ).rejects.toMatchObject({ constraint: 'FK_orders_accepted_quote' });
      await db.manager.update(OrderEntity, orderId, { acceptedQuoteId: id });
      const revised = await issue(orderId, { quoteNo: 2 });
      await accept(revised);
      await db.manager.update(OrderEntity, orderId, {
        acceptedQuoteId: revised,
      });
      await expect(
        db.manager.update(QuoteEntity, id, { status: QuoteStatus.SUPERSEDED }),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        db.manager.findOneByOrFail(QuoteEntity, { id }),
      ).resolves.toMatchObject({ status: QuoteStatus.ACCEPTED });
    });

    it('rejects ESTIMATE acceptance, invalid totals and non-SYP or invalid money', async () => {
      const estimateOrder = await order();
      const estimate = await issue(estimateOrder, {
        quoteType: QuoteType.ESTIMATE,
      });
      await expect(accept(estimate)).rejects.toMatchObject({
        constraint: 'CHK_quotes_acceptance',
      });
      const orderId = await order();
      await expect(
        issue(orderId, { currencyCode: 'USD' }),
      ).rejects.toMatchObject({ constraint: 'CHK_quotes_currency' });
      await expect(issue(orderId, { subtotal: 'NaN' })).rejects.toMatchObject({
        constraint: 'CHK_quotes_amounts',
      });
      await expect(
        issue(orderId, { grandTotal: '10.1235' }),
      ).rejects.toMatchObject({ constraint: 'CHK_quotes_totals' });
      await expect(
        db.transaction((manager) => insertQuote(manager, orderId)),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        db.transaction(async (manager) => {
          const id = await insertQuote(manager, orderId);
          await manager.insert(
            QuoteLineEntity,
            baseLine(id, { lineTotal: '10.1235' }),
          );
        }),
      ).rejects.toMatchObject({ code: '23514' });
    });

    it('requires same-quote BASE targets, one tax per base and appropriate source IDs', async () => {
      const foreign = await issue(await order());
      const foreignBase = await db.manager.findOneByOrFail(QuoteLineEntity, {
        quoteId: foreign,
      });
      const orderId = await order();
      const withBase = (
        fn: (manager: EntityManager, base: QuoteLineInsert) => Promise<unknown>,
      ) =>
        db.transaction(async (manager) => {
          const quoteId = await insertQuote(manager, orderId, {
            surchargeTotal: '1',
            serviceTotal: '11.1234',
            grandTotal: '11.1234',
          });
          const base = baseLine(quoteId);
          await manager.insert(QuoteLineEntity, base);
          await fn(manager, base);
        });
      const surcharge = (
        base: QuoteLineInsert,
        targetLineId: string,
        lineNo = 2,
      ) =>
        baseLine(base.quoteId, {
          lineNo,
          lineType: QuoteLineType.SURCHARGE,
          targetLineId,
          lineTotal: '1',
        });
      await expect(
        withBase((manager, base) =>
          manager.insert(QuoteLineEntity, surcharge(base, foreignBase.id)),
        ),
      ).rejects.toMatchObject({ constraint: 'FK_quote_lines_target_quote' });
      await expect(
        withBase(async (manager, base) => {
          const extra = surcharge(base, base.id);
          await manager.insert(QuoteLineEntity, [
            { ...extra, lineTotal: '0' },
            surcharge(base, extra.id, 3),
          ]);
        }),
      ).rejects.toThrow('must target a BASE line');
      const tax = (base: QuoteLineInsert, lineNo: number) =>
        baseLine(base.quoteId, {
          lineNo,
          lineType: QuoteLineType.TAX,
          sourceType: QuoteLineSource.TAX,
          taxRateId,
          targetLineId: base.id,
        });
      await expect(
        withBase((manager, base) =>
          manager.insert(QuoteLineEntity, [tax(base, 2), tax(base, 3)]),
        ),
      ).rejects.toMatchObject({ constraint: 'UQ_quote_lines_tax_target' });
      await expect(
        withBase((manager, base) =>
          manager.insert(QuoteLineEntity, { ...tax(base, 2), taxRateId: null }),
        ),
      ).rejects.toMatchObject({ constraint: 'CHK_quote_lines_sources' });
    });

    it('prevents edit, deletion, truncation and late append to issued content', async () => {
      const orderId = await order();
      const id = await issue(orderId);
      const line = await db.manager.findOneByOrFail(QuoteLineEntity, {
        quoteId: id,
      });
      await expect(
        db.manager.update(QuoteEntity, id, {
          status: QuoteStatus.REJECTED,
          requestSnapshot: {},
        }),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(db.manager.delete(QuoteEntity, id)).rejects.toMatchObject({
        code: '23514',
      });
      await expect(
        db.manager.update(QuoteLineEntity, line.id, { lineTotal: '0' }),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        db.manager.delete(QuoteLineEntity, line.id),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(db.query('TRUNCATE quote_lines')).rejects.toMatchObject({
        code: '23514',
      });
      await expect(
        db.manager.insert(
          QuoteLineEntity,
          baseLine(id, { lineNo: 2, lineTotal: '0' }),
        ),
      ).rejects.toMatchObject({ code: '23514' });
      const nextOrder = await order();
      await expect(
        db.transaction(async (manager) => {
          const quoteId = await insertQuote(manager, nextOrder);
          await manager.insert(QuoteLineEntity, baseLine(quoteId));
          await manager.query('SET CONSTRAINTS ALL IMMEDIATE');
          await manager.insert(
            QuoteLineEntity,
            baseLine(quoteId, { lineNo: 2 }),
          );
        }),
      ).rejects.toMatchObject({ code: '23514' });
    });

    describe('Furniture Moving Single Trip issuance', () => {
      let pricing: PricingService;
      let pricingFixture: Awaited<
        ReturnType<ReturnType<typeof Test.createTestingModule>['compile']>
      >;
      const identity: JwtIdentity = {
        auth0Id: 'auth0|quote-fixture-1',
        clientId: 'fixture',
        connection: 'fixture',
        issuedAt: 0,
        expiresAt: 1,
        tokenBinding: 'fixture',
      };

      beforeAll(async () => {
        await db.transaction((manager) =>
          seedDevelopmentPricing(manager, true),
        );
        await db.manager.update(Service, serviceId, { isActive: true });
        pricingFixture = await Test.createTestingModule({
          imports: [
            ConfigModule.forRoot({
              isGlobal: true,
              ignoreEnvFile: true,
              skipProcessEnv: true,
            }),
            TypeOrmModule.forRoot({
              type: 'postgres',
              manualInitialization: true,
            }),
            PricingModule,
          ],
        })
          .overrideProvider(getDataSourceToken())
          .useValue(db)
          .overrideProvider(RedisService)
          .useValue({})
          .overrideProvider(ConfigService)
          .useValue({
            get: () => undefined,
            getOrThrow(key: string) {
              if (key === 'HTTP_RATE_LIMIT_WINDOW_SECONDS') return 60;
              if (key === 'OTP_HMAC_SECRET') return 'a'.repeat(64);
              if (key === 'AUTH0_MANAGEMENT_AUDIENCE')
                return 'https://test.example/api/v2/';
              return 'test.example';
            },
          })
          .compile();
        pricing = pricingFixture
          .select(PricingModule)
          .get(PricingService, { strict: true });
      });

      async function fixture(
        initialStatus:
          | OrderStatus.DRAFT
          | OrderStatus.AWAITING_APPROVAL = OrderStatus.AWAITING_APPROVAL,
      ) {
        const orderId = await order();
        if (initialStatus === OrderStatus.DRAFT) {
          await db.manager.update(
            OrderEntity,
            { id: orderId },
            { status: OrderStatus.DRAFT },
          );
        }
        const facts: QuoteOrderFacts = {
          orderId,
          customerId,
          version: 1,
          status: initialStatus,
          serviceId,
          serviceSlug: 'furniture-moving',
          submissionReady: true,
          tripFlow: 'SINGLE_TRIP',
          hasAdditionalServices: false,
          origin: {
            stopId: randomUUID(),
            latitude: 33.5,
            longitude: 36.3,
            floorNo: 3,
            elevatorType: ElevatorType.NONE,
          },
          destination: {
            stopId: randomUUID(),
            latitude: 33.6,
            longitude: 36.3,
            floorNo: 2,
            elevatorType: ElevatorType.PASSENGER,
          },
          movingWindow: {
            startAt: '2098-01-01T10:00:00.000Z',
            endAt: '2098-01-01T11:00:00.000Z',
          },
        };
        const audit = new AuditService();
        const transitionOrders = new OrdersService(
          db,
          {
            findByAuth0Id: vi.fn().mockResolvedValue({
              id: customerId,
              roleId: 5,
              role: { code: RoleCode.CUSTOMER },
              status: UserStatus.ACTIVE,
            }),
          } as unknown as UsersService,
          {
            lockPermissionScope: vi.fn().mockResolvedValue(PermissionScope.OWN),
          } as unknown as RolesService,
          {
            assertServiceCanStartDraft: vi.fn(),
            resolveDraftPolicy: vi.fn(),
            reviewPackageEligibility: vi.fn(),
          },
          {
            resolveOwnedCoveredAddress: vi.fn(),
            projectDraftAddressSnapshot: vi.fn(),
          },
          { assertNoProtectedReferences: vi.fn() },
          new OrdersAuditAdapter(audit),
          new IdempotencyService(),
        );
        const orders: QuoteOrderSource = {
          readOwned: vi
            .fn<QuoteOrderSource['readOwned']>()
            .mockResolvedValue({ orderId, customerId }),
          readIssuable: vi
            .fn<QuoteOrderSource['readIssuable']>()
            .mockResolvedValue(facts),
          lockIssuable: vi.fn<QuoteOrderSource['lockIssuable']>(
            async (_command, manager) => {
              // Simulate the missing Orders-owned provider at its proposed boundary.
              await manager.findOneOrFail(OrderEntity, {
                where: { id: orderId },
                lock: { mode: 'pessimistic_write' },
              });
              return facts;
            },
          ),
          markIssued: (command, manager) =>
            transitionOrders.markFurnitureQuoteIssued(
              command.identity,
              command.orderId,
              command.expectedVersion,
              command.requestId,
              manager,
            ),
        };
        const routing = new RoutingService(new ConfigService());
        const route = vi
          .spyOn(routing, 'getRoute')
          .mockResolvedValue({ distanceMeters: 10_000, durationSeconds: 1000 });
        const policy: QuoteIssuancePolicy = {
          resolve: vi.fn<QuoteIssuancePolicy['resolve']>(
            async ({ asOf, chargeKinds }) => ({
              rounding: 'DEVELOPMENT_HALF_UP',
              expiresAt: new Date(asOf.getTime() + 300_000),
              taxByChargeKind: Object.fromEntries<QuoteTaxTreatment>(
                chargeKinds.map((kind) => [
                  kind,
                  kind === 'TRIP_BASE'
                    ? { classification: 'TAXABLE', taxCode: 'QUOTE_TEST_ONLY' }
                    : { classification: 'NON_TAXABLE' },
                ]),
              ),
            }),
          ),
        };
        const service = new FurnitureQuoteIssuance(
          db,
          orders,
          routing,
          pricing,
          policy,
          audit,
          new IdempotencyService(),
        );
        const command = {
          orderId,
          identity,
          expectedVersion: 1,
          requestId: randomUUID(),
          idempotencyKey: randomUUID(),
        };
        return {
          orderId,
          facts,
          orders,
          command,
          audit,
          service,
          route,
          policy,
        };
      }

      it('issues a reconciled FINAL with real tariff and tax sources and replays without routing again', async () => {
        const f = await fixture();
        const result = await f.service.issue(f.command);
        expect(result).toMatchObject({
          quoteNo: 1,
          quoteType: QuoteType.FINAL,
          subtotal: '3500.0000',
          taxTotal: '50.0000',
          grandTotal: '3550.0000',
        });
        expect(result.requestHash).toMatch(/^[a-f0-9]{64}$/);
        const quote = await db.manager.findOneByOrFail(QuoteEntity, {
          id: result.quoteId,
        });
        expect(quote).toMatchObject({
          status: QuoteStatus.ACTIVE,
          depositTotal: '0.0000',
          requestSnapshot: {
            schema_version: 1,
            base_order_version: 1,
            moving_window: { start_at: f.facts.movingWindow.startAt },
          },
        });
        const lines = await db.manager.find(QuoteLineEntity, {
          where: { quoteId: result.quoteId },
          order: { lineNo: 'ASC' },
        });
        expect(lines.map((line) => line.lineTotal)).toEqual([
          '1000.0000',
          '500.0000',
          '1500.0000',
          '500.0000',
          '50.0000',
        ]);
        expect(lines[0]).toMatchObject({
          sourceType: QuoteLineSource.RATE,
          rateType: 'FURNITURE_TRIP_BASE',
          priceRateId: expect.any(String),
        });
        expect(lines[4]).toMatchObject({
          sourceType: QuoteLineSource.TAX,
          taxRateId,
          targetLineId: lines[0].id,
        });
        expect(lines[1].calculationSnapshot).toMatchObject({
          tax_classification: 'NON_TAXABLE',
          distance: { meters: '10000' },
        });
        expect(
          await db.manager.countBy(AuditLogEntity, {
            entityId: result.quoteId,
            action: 'QUOTE_ISSUED',
          }),
        ).toBe(1);

        vi.mocked(f.orders.readIssuable).mockRejectedValue(
          new Error('Order is no longer an issuable draft'),
        );
        await expect(f.service.issue(f.command)).resolves.toEqual(result);
        expect(f.orders.readIssuable).toHaveBeenCalledTimes(1);
        expect(f.route).toHaveBeenCalledTimes(1);
        await expect(
          f.service.issue({ ...f.command, expectedVersion: 2 }),
        ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_CONFLICT' });
      });

      it('rolls back the quote and order transition together, then issues against the committed order version', async () => {
        const f = await fixture(OrderStatus.DRAFT);
        const originalAppend = f.audit.append.bind(f.audit);
        const auditSpy = vi
          .spyOn(f.audit, 'append')
          .mockImplementation(async (manager, event) => {
            if (event.action === 'ORDER_QUOTE_ISSUED')
              throw new Error('order audit unavailable');
            return originalAppend(manager, event);
          });
        await expect(f.service.issue(f.command)).rejects.toThrow(
          'order audit unavailable',
        );
        expect(
          await db.manager.findOneByOrFail(OrderEntity, { id: f.orderId }),
        ).toMatchObject({
          status: OrderStatus.DRAFT,
          version: 1,
        });
        expect(
          await db.manager.countBy(QuoteEntity, { orderId: f.orderId }),
        ).toBe(0);
        expect(
          await db.manager.countBy(OrderStatusHistoryEntity, {
            orderId: f.orderId,
          }),
        ).toBe(0);
        auditSpy.mockRestore();

        const result = await f.service.issue(f.command);
        expect(result.baseOrderVersion).toBe(2);
        expect(
          await db.manager.findOneByOrFail(OrderEntity, { id: f.orderId }),
        ).toMatchObject({
          status: OrderStatus.AWAITING_APPROVAL,
          version: 2,
        });
        expect(
          await db.manager.findOneByOrFail(QuoteEntity, { id: result.quoteId }),
        ).toMatchObject({
          baseOrderVersion: 2,
          requestSnapshot: { base_order_version: 2 },
        });
        expect(
          await db.manager.findBy(OrderStatusHistoryEntity, {
            orderId: f.orderId,
          }),
        ).toMatchObject([
          {
            fromStatus: OrderStatus.DRAFT,
            toStatus: OrderStatus.AWAITING_APPROVAL,
            orderVersion: 2,
            actionCode: 'QUOTE_ISSUED',
          },
        ]);
        await expect(f.service.issue(f.command)).resolves.toEqual(result);
        expect(
          await db.manager.countBy(OrderStatusHistoryEntity, {
            orderId: f.orderId,
          }),
        ).toBe(1);
      });

      it('expires a stale offer, supersedes a live offer, and rolls both changes back when audit fails', async () => {
        const f = await fixture();
        const old = await issue(f.orderId, {
          createdAt: new Date('2025-01-01T00:00:00Z'),
          expiresAt: new Date('2025-01-02T00:00:00Z'),
        });
        const current = await f.service.issue(f.command);
        expect(current.quoteNo).toBe(2);
        expect(
          await db.manager.findOneByOrFail(QuoteEntity, { id: old }),
        ).toMatchObject({ status: QuoteStatus.EXPIRED });
        const next = { ...f.command, idempotencyKey: randomUUID() };
        vi.spyOn(f.audit, 'append').mockRejectedValueOnce(
          new Error('audit unavailable'),
        );
        await expect(f.service.issue(next)).rejects.toThrow(
          'audit unavailable',
        );
        expect(
          await db.manager.countBy(QuoteEntity, { orderId: f.orderId }),
        ).toBe(2);
        expect(
          await db.manager.findOneByOrFail(QuoteEntity, {
            id: current.quoteId,
          }),
        ).toMatchObject({ status: QuoteStatus.ACTIVE });
        const revised = await f.service.issue(next);
        expect(revised).toMatchObject({
          quoteNo: 3,
          requestHash: current.requestHash,
        });
        expect(
          await db.manager.findOneByOrFail(QuoteEntity, {
            id: current.quoteId,
          }),
        ).toMatchObject({ status: QuoteStatus.SUPERSEDED });
      });

      it('blocks stale facts, unsupported flows and absent tax policy and reconciles development rounding', async () => {
        const f = await fixture();
        vi.mocked(f.orders.readIssuable).mockResolvedValueOnce({
          ...f.facts,
          tripFlow: 'CONSULTATION',
        });
        await expect(f.service.issue(f.command)).rejects.toMatchObject({
          code: 'QUOTE_FLOW_UNSUPPORTED',
        });
        expect(f.route).not.toHaveBeenCalled();
        vi.mocked(f.orders.lockIssuable).mockResolvedValueOnce({
          ...f.facts,
          version: 2,
        });
        await expect(f.service.issue(f.command)).rejects.toMatchObject({
          code: 'ORDER_VERSION_CONFLICT',
        });
        vi.mocked(f.policy.resolve).mockResolvedValueOnce({
          rounding: 'DEVELOPMENT_HALF_UP',
          expiresAt: new Date('2099-01-01T00:00:00Z'),
          taxByChargeKind: {},
        });
        await expect(f.service.issue(f.command)).rejects.toMatchObject({
          code: 'QUOTE_TAX_POLICY_REQUIRED',
        });
        expect(
          await db.manager.countBy(QuoteEntity, { orderId: f.orderId }),
        ).toBe(0);
        f.route.mockResolvedValueOnce({
          distanceMeters: 10000.001,
          durationSeconds: 1000,
        });
        const allocated = await f.service.issue(f.command);
        expect(allocated).toMatchObject({
          subtotal: '3500.0000',
          taxTotal: '50.0000',
          grandTotal: '3550.0000',
        });
        expect(
          await db.manager.countBy(QuoteEntity, { orderId: f.orderId }),
        ).toBe(1);
      });

      it('prevents concurrent issuances from duplicating an active quote or a command result', async () => {
        const f = await fixture();
        const attempts = await Promise.allSettled([
          f.service.issue(f.command),
          f.service.issue(f.command),
        ]);
        expect(attempts.some((attempt) => attempt.status === 'fulfilled')).toBe(
          true,
        );
        for (const attempt of attempts) {
          if (attempt.status === 'rejected')
            expect(attempt.reason).toMatchObject({
              code: 'QUOTE_ISSUANCE_CONFLICT',
            });
        }
        const replay = await f.service.issue(f.command);
        expect(
          await db.manager.countBy(QuoteEntity, { orderId: f.orderId }),
        ).toBe(1);
        expect(
          await db.manager.findOneByOrFail(QuoteEntity, {
            orderId: f.orderId,
            status: QuoteStatus.ACTIVE,
          }),
        ).toMatchObject({ id: replay.quoteId });
      });
    });

    it('rolls back and reapplies Quotes without changing existing Orders or Pricing data and with no schema drift', async () => {
      expect(db.getMetadata(QuoteEntity).columns).toHaveLength(27);
      expect(db.getMetadata(QuoteLineEntity).columns).toHaveLength(15);
      expect((await db.driver.createSchemaBuilder().log()).upQueries).toEqual(
        [],
      );

      const orders = await db.manager.count(OrderEntity);
      const prices = await db.manager.count(PriceRate);
      await removeExpirationIndexFromFixture(db);
      await db.undoLastMigration(); // Package display-name migration
      await db.undoLastMigration();
      expect(
        await db.query(`
      SELECT to_regclass('quotes') AS quotes, to_regclass('quote_lines') AS lines,
             to_regtype('quote_status_enum') AS status, to_regtype('pricing_unit_enum') IS NOT NULL AS pricing
    `),
      ).toEqual([{ quotes: null, lines: null, status: null, pricing: true }]);
      expect(await db.manager.count(OrderEntity)).toBe(orders);
      expect(
        await db.query(
          'SELECT count(*)::int AS linked FROM orders WHERE accepted_quote_id IS NOT NULL',
        ),
      ).toEqual([{ linked: 0 }]);
      expect(await db.manager.count(PriceRate)).toBe(prices);
      expect((await db.runMigrations()).map(({ name }) => name)).toEqual([
        'CreateQuotes1796342400001',
        'RenameDefaultPackageDisplayNames1796342400002',
        'IndexIdempotencyExpiration1796342400003',
      ]);
      expect((await db.driver.createSchemaBuilder().log()).upQueries).toEqual(
        [],
      );
    });
  },
);
