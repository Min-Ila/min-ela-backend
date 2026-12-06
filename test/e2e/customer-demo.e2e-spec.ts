import { randomBytes, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuditLogEntity } from '../../project/src/audit/audit-log.entity.js';
import type { JwtIdentity } from '../../project/src/auth/jwt-identity.interface.js';
import { JwtVerificationService } from '../../project/src/auth/jwt-verification.service.js';
import { configureApp } from '../../project/src/config/configure-app.js';
import { seedCustomerDemoTax } from '../../project/src/database/seeds/customer-demo-tax.seed.js';
import { seedPackages } from '../../project/src/database/seeds/packages.seed.js';
import { seedDevelopmentPricing } from '../../project/src/database/seeds/pricing-development.seed.js';
import { seedServiceComponents } from '../../project/src/database/seeds/service-components.seed.js';
import { seedServices } from '../../project/src/database/seeds/services.seed.js';
import { DemoCustomerFlowPolicy } from '../../project/src/demo/demo-customer-flow.policy.js';
import { Area } from '../../project/src/geography/entities/area.entity.js';
import { DeliveryZone } from '../../project/src/geography/entities/delivery-zone.entity.js';
import { Governorate } from '../../project/src/geography/entities/governorate.entity.js';
import { GeographicValidator } from '../../project/src/geography/validators/geographic.validator.js';
import { DemoAssessmentWorker } from '../../project/src/assessments/demo-assessment-worker.js';
import { DemoOrderExecutionWorker } from '../../project/src/booking/demo-order-execution.worker.js';
import { Package } from '../../project/src/catalog/entities/package.entity.js';
import { Service } from '../../project/src/catalog/entities/service.entity.js';
import type { QuoteViewDto } from '../../project/src/quotes/dto/quote-view.dto.js';
import { OrdersService } from '../../project/src/orders/services/orders.service.js';
import { RoleCode } from '../../project/src/roles/role-code.enum.js';
import { RoleEntity } from '../../project/src/roles/role.entity.js';
import { UserEntity } from '../../project/src/users/user.entity.js';
import { migrateTestDatabase } from '../support/postgres.js';

const areaId = '1';
function unavailable(code: string, message: string) {
  return { error: { code, message, details: [] } };
}
const scenarios = [
  {
    slug: 'box-rental',
    phases: ['boxDelivery', 'boxReturn'],
    calculator: true,
  },
  {
    slug: 'box-rental-moving',
    phases: ['boxDelivery', 'moving', 'boxReturn'],
    calculator: true,
  },
  { slug: 'furniture-moving', phases: ['moving'], assessment: true },
  {
    slug: 'full-moving',
    phases: ['boxDelivery', 'moving', 'boxReturn'],
    packageCode: 'HOME_SMALL',
  },
];

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'Customer Demo HTTP journeys',
  () => {
    let app: NestExpressApplication;
    let db: DataSource;
    let http: ReturnType<typeof request>;
    let originAddressId: string;
    let destinationAddressId: string;
    const identities = new Map<string, JwtIdentity>();
    const routing = vi.fn<typeof fetch>();
    const authorization = (token: string) => ({
      Authorization: `Bearer ${token}`,
    });

    beforeAll(async () => {
      const redis = new URL(process.env.OTP_TEST_REDIS_URL ?? 'invalid:');
      if (
        redis.protocol !== 'redis:' ||
        redis.hostname !== '127.0.0.1' ||
        redis.pathname !== '/15' ||
        !redis.port
      )
        throw new Error(
          'Customer Demo requires isolated loopback Redis database 15',
        );
      ({ db } = await migrateTestDatabase('min_ela_customer_demo_http_test'));
      await db.transaction(async (manager) => {
        await seedServiceComponents(manager);
        await seedServices(manager);
        await seedPackages(manager);
        await manager.update(Service, { isActive: false }, { isActive: true });
        await manager.update(Package, { isActive: false }, { isActive: true });
        await seedDevelopmentPricing(manager, true);
        await seedCustomerDemoTax(manager, true);
        const area = await manager.findOneByOrFail(Area, { id: areaId });
        const zone = await manager.save(DeliveryZone, {
          name: 'Demo test zone',
          isServiceable: true,
        });
        await manager.update(Governorate, area.governorateId, {
          isActive: true,
        });
        await manager.update(Area, area.id, { deliveryZoneId: zone.id });
        const role = await manager.findOneByOrFail(RoleEntity, {
          code: RoleCode.CUSTOMER,
        });
        for (const [index, token] of ['owner', 'other'].entries()) {
          const auth0Id = `auth0|demo-${token}`;
          await manager.save(UserEntity, {
            auth0Id,
            email: `${token}@demo.example.test`,
            phone: `+96394000000${index}`,
            roleId: role.id,
            firstName: 'Demo',
            lastName: 'Customer',
          });
          const issuedAt = Math.floor(Date.now() / 1000);
          identities.set(token, {
            auth0Id,
            clientId: 'demo-client',
            connection: 'demo-connection',
            issuedAt,
            expiresAt: issuedAt + 900,
            tokenBinding: randomBytes(32).toString('hex'),
          });
        }
      });
      const environment = {
        NODE_ENV: 'test',
        DEMO_CUSTOMER_FLOW: 'true',
        DB_HOST: '127.0.0.1',
        DB_PORT: String(process.env.POSTGRES_TEST_PORT),
        DB_USERNAME: 'min_ela_test',
        DB_PASSWORD: 'overridden',
        DB_DATABASE: 'min_ela_customer_demo_http_test',
        REDIS_URL: redis.href,
        AUTH0_DOMAIN: 'demo.example.test',
        AUTH0_AUDIENCE: 'https://api.demo.example.test',
        AUTH0_ALLOWED_CLIENT_IDS: 'demo-client',
        AUTH0_CUSTOMER_CLIENT_IDS: 'demo-client',
        AUTH0_CUSTOMER_CONNECTIONS: 'demo-connection',
        AUTH0_MANAGEMENT_CLIENT_ID: 'fixture',
        AUTH0_MANAGEMENT_CLIENT_SECRET: 'fixture',
        AUTH0_MANAGEMENT_AUDIENCE: 'https://demo.example.test/api/v2/',
        OTP_HMAC_SECRET: randomBytes(32).toString('hex'),
        MSGPLUS_API_KEY: 'fixture',
        MSGPLUS_BASE_URL: 'https://sms.msgplus.tech/api/v1',
        MSGPLUS_SENDER_NAME: 'fixture',
        MSGPLUS_TEMPLATE_ID: '3',
      };
      for (const [key, value] of Object.entries(environment))
        vi.stubEnv(key, value);
      routing.mockImplementation(async () =>
        Response.json({
          code: 'Ok',
          routes: [{ distance: 3000, duration: 450 }],
        }),
      );
      vi.stubGlobal('fetch', routing);
      const { AppModule } = await import('../../project/src/app.module.js');
      const module = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(getDataSourceToken())
        .useValue(db)
        .overrideProvider(JwtVerificationService)
        .useValue({
          verifyAccessToken: async (token: string) => identities.get(token),
        })
        .compile();
      app = module.createNestApplication<NestExpressApplication>({
        logger: ['warn', 'error'],
      });
      configureApp(app);
      await app.init();
      http = request(app.getHttpServer());
      const createAddress = async (label: string, longitude: number) => {
        const response = await http
          .post('/v1/addresses')
          .set(authorization('owner'))
          .send({
            areaId,
            label,
            addressLine: 'Fixture street',
            floorNo: 0,
            elevatorType: 'NONE',
            propertyType: 'APARTMENT',
            latitude: 33.566883,
            longitude,
          })
          .expect(201);
        return (response.body as { id: string }).id;
      };
      originAddressId = await createAddress('Origin', 36.322161);
      destinationAddressId = await createAddress('Destination', 36.322162);
    }, 30_000);

    afterAll(async () => {
      try {
        await app?.close();
      } finally {
        if (db?.isInitialized) await db.destroy();
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
      }
    });

    it('returns sanitized location errors from the Geography services', async () => {
      const area = await db.manager.findOneByOrFail(Area, { id: areaId });
      const withoutBoundary = await db.manager.save(Area, {
        governorateId: area.governorateId,
        name: 'No boundary fixture',
      });
      const location = { latitude: 33.566883, longitude: 36.322161 };
      await http
        .post('/v1/addresses')
        .set(authorization('owner'))
        .send({
          ...location,
          areaId: withoutBoundary.id,
          label: 'Fixture',
          addressLine: 'Fixture street',
          floorNo: 0,
          elevatorType: 'NONE',
          propertyType: 'APARTMENT',
        })
        .expect(
          503,
          unavailable(
            'AREA_BOUNDARY_UNAVAILABLE',
            'Area boundary is unavailable',
          ),
        )
        .expect('X-Request-Id', /^[\w-]+$/);
      const lookup = vi
        .spyOn(app.get(GeographicValidator), 'findAreaIdsForPoint')
        .mockReturnValueOnce(['9223372036854775807']);
      try {
        await http
          .post('/v1/locations/resolve')
          .send(location)
          .expect(
            503,
            unavailable(
              'LOCATION_DATA_INCONSISTENT',
              'Location data is inconsistent',
            ),
          )
          .expect('X-Request-Id', /^[\w-]+$/);
      } finally {
        lookup.mockRestore();
      }
    });

    it.each(scenarios)(
      'prices and confirms $slug with persisted Audit and ownership',
      async (scenario) => {
        const { slug, phases, calculator, assessment, packageCode } = scenario;
        const { id: serviceId } = await db.manager.findOneByOrFail(Service, {
          slug,
        });
        await http.post('/v1/orders').send({ serviceId }).expect(401);
        const owner = authorization('owner');
        const start = await http
          .post('/v1/orders')
          .set(owner)
          .set('Idempotency-Key', randomUUID())
          .send({ serviceId })
          .expect(201);
        const { id, version } = (
          start.body as { order: { id: string; version: number } }
        ).order;
        const order = `/v1/orders/${id}`;
        const quotes = `${order}/quotes`;
        const windows = Object.fromEntries(
          await Promise.all(
            phases.map(async (phase, index) => {
              const date = new Date(Date.now() + (index + 2) * 86_400_000)
                .toISOString()
                .slice(0, 10);
              const { body } = await http
                .get('/v1/availability/windows')
                .set(owner)
                .query({ serviceId, areaId, phase, date })
                .expect(200);
              return [
                phase,
                (body as { startAt: string; endAt: string }[])[0],
              ] as const;
            }),
          ),
        );
        const estimate = {
          propertyType: 'HOME',
          roomsCount: 2,
          density: 'medium',
        };
        if (calculator)
          await http
            .post('/v1/box-calculator/estimate')
            .set(owner)
            .send({ serviceId, ...estimate })
            .expect(200);
        const pkg = packageCode
          ? await db.manager.findOneByOrFail(Package, { code: packageCode })
          : null;
        const patch = {
          expectedVersion: version,
          addresses:
            slug === 'box-rental'
              ? {
                  boxDeliveryAddressId: originAddressId,
                  boxReturnAddressId: destinationAddressId,
                }
              : { originAddressId, destinationAddressId },
          windows,
          ...(calculator && { boxQuantity: 10, boxCalculator: estimate }),
          ...(assessment && { inspectionRequested: true }),
          ...(pkg && { packageId: pkg.id, propertyDetails: { roomsCount: 2 } }),
        };
        if (slug === 'box-rental') {
          const demo = vi
            .spyOn(app.get(DemoCustomerFlowPolicy), 'isEnabled')
            .mockReturnValue(false);
          try {
            await http
              .patch(order)
              .set(owner)
              .set('Idempotency-Key', randomUUID())
              .send(patch)
              .expect(
                503,
                unavailable(
                  'BOX_CALCULATOR_UNAVAILABLE',
                  'The box calculator is unavailable.',
                ),
              )
              .expect('X-Request-Id', /^[\w-]+$/);
          } finally {
            demo.mockRestore();
          }
        }
        const saved = await http
          .patch(order)
          .set(owner)
          .set('Idempotency-Key', randomUUID())
          .send(patch)
          .expect(200);
        const expectedVersion = (saved.body as { order: { version: number } })
          .order.version;
        let quote: QuoteViewDto;
        if (assessment) {
          const demo = vi
            .spyOn(app.get(DemoCustomerFlowPolicy), 'isEnabled')
            .mockReturnValue(false);
          try {
            await http
              .post(`${order}/assessment-request`)
              .set(owner)
              .send({ expectedVersion })
              .expect(
                503,
                unavailable(
                  'ASSESSMENT_UNAVAILABLE',
                  'Inspection requests are unavailable.',
                ),
              )
              .expect('X-Request-Id', /^[\w-]+$/);
          } finally {
            demo.mockRestore();
          }
          await http
            .post(`${order}/assessment-request`)
            .set(owner)
            .send({ expectedVersion })
            .expect(200)
            .expect(({ body }) =>
              expect(body).toMatchObject({ status: 'AWAITING_INSPECTION' }),
            );
          // Move the application clock past the persisted request's grace period.
          const afterGrace = Date.now() + 11_000;
          const clock = vi.spyOn(Date, 'now').mockReturnValue(afterGrace);
          try {
            expect(
              await app.get(OrdersService).listDemoAssessmentJobs(),
            ).toEqual([expect.objectContaining({ orderId: id })]);
            await app.get(DemoAssessmentWorker).runOnce();
          } finally {
            clock.mockRestore();
          }
          const { body } = await http.get(quotes).set(owner).expect(200);
          [quote] = body as QuoteViewDto[];
          expect(quote).toMatchObject({ status: 'ACTIVE', quoteType: 'FINAL' });
        } else {
          const key = randomUUID();
          const issue = () =>
            http
              .post(quotes)
              .set(owner)
              .set('Idempotency-Key', key)
              .send({ expectedVersion });
          if (slug === 'box-rental-moving') {
            await routing.withImplementation(
              async () => {
                throw new Error('fixture transport diagnostic');
              },
              async () => {
                await issue()
                  .expect(
                    503,
                    unavailable(
                      'ROUTING_UNAVAILABLE',
                      'Road routing service is temporarily unavailable',
                    ),
                  )
                  .expect('X-Request-Id', /^[\w-]+$/);
              },
            );
            vi.stubEnv('NODE_ENV', 'production');
            try {
              await issue()
                .expect(
                  503,
                  unavailable(
                    'QUOTE_POLICY_NOT_CONFIGURED',
                    'Quote issuance is unavailable',
                  ),
                )
                .expect('X-Request-Id', /^[\w-]+$/);
            } finally {
              vi.stubEnv('NODE_ENV', 'test');
            }
          }
          const { body } = await issue().expect(201);
          quote = body as QuoteViewDto;
          await issue().expect(201, body);
        }
        expect(quote).toMatchObject({
          orderId: id,
          status: 'ACTIVE',
          currencyCode: 'SYP',
        });
        expect(Number(quote.taxTotal)).toBeGreaterThan(0);
        expect(Number(quote.grandTotal)).toBeGreaterThan(0);
        await http.get(quotes).set(authorization('other')).expect(404);
        const accept = (key: string) =>
          http
            .post(`${quotes}/${quote.id}/accept`)
            .set(owner)
            .set('Idempotency-Key', key)
            .send({
              expectedVersion: quote.baseOrderVersion,
              requestHash: quote.requestHash,
              consent: true,
            });
        const key = randomUUID();
        const otherKey = randomUUID();
        const concurrent = await Promise.all([accept(key), accept(otherKey)]);
        expect(
          concurrent.map(({ status }) => status).sort((a, b) => a - b),
        ).toEqual([200, 409]);
        const confirmed = concurrent.find(({ status }) => status === 200)!;
        expect(confirmed.body).toMatchObject({
          orderId: id,
          status: 'CONFIRMED',
          acceptedQuoteId: quote.id,
        });
        await accept(concurrent[0].status === 200 ? key : otherKey).expect(
          200,
          confirmed.body,
        );
        const execution = app.get(DemoOrderExecutionWorker);
        const steps = calculator || pkg ? 5 : 4;
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
          for (let step = 0; step < steps; step++) {
            vi.setSystemTime(Date.now() + 16_000);
            await execution.runOnce();
            await execution.runOnce();
          }
        } finally {
          vi.useRealTimers();
        }
        const timeline = await http
          .get(`${order}/timeline`)
          .set(owner)
          .expect(200);
        expect(timeline.body).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ status: 'DRAFT' }),
            expect.objectContaining({ status: 'AWAITING_APPROVAL' }),
            expect.objectContaining({ status: 'CONFIRMED' }),
            expect.objectContaining({ status: 'CLOSED' }),
          ]),
        );
        expect(
          await db.manager.countBy(AuditLogEntity, {
            entityId: id,
            action: 'ORDER_CONFIRMED',
          }),
        ).toBe(1);
      },
      35_000,
    );

    // ORD-01 (DEC-01). Time passing is represented by moving the persisted
    // appointment into the past; quote content and expiry stay untouched.
    it.each(['box-rental-moving', 'furniture-moving'] as const)(
      'recovers a quoted $0 order whose appointment passed and books a new quote',
      async (slug) => {
        const scenario = scenarios.find((item) => item.slug === slug)!;
        const owner = authorization('owner');
        const { id: serviceId } = await db.manager.findOneByOrFail(Service, {
          slug,
        });
        const futureWindows = async (offsetDays: number) =>
          Object.fromEntries(
            await Promise.all(
              scenario.phases.map(async (phase, index) => {
                const date = new Date(
                  Date.now() + (index + offsetDays) * 86_400_000,
                )
                  .toISOString()
                  .slice(0, 10);
                const { body } = await http
                  .get('/v1/availability/windows')
                  .set(owner)
                  .query({ serviceId, areaId, phase, date })
                  .expect(200);
                return [
                  phase,
                  (body as { startAt: string; endAt: string }[])[0],
                ] as const;
              }),
            ),
          );
        const start = await http
          .post('/v1/orders')
          .set(owner)
          .set('Idempotency-Key', randomUUID())
          .send({ serviceId })
          .expect(201);
        const { id, version } = (
          start.body as { order: { id: string; version: number } }
        ).order;
        const order = `/v1/orders/${id}`;
        const quotes = `${order}/quotes`;
        const recover = `${order}/recover-for-rescheduling`;
        const estimate = {
          propertyType: 'HOME',
          roomsCount: 2,
          density: 'medium',
        };
        const saved = await http
          .patch(order)
          .set(owner)
          .set('Idempotency-Key', randomUUID())
          .send({
            expectedVersion: version,
            addresses: { originAddressId, destinationAddressId },
            windows: await futureWindows(2),
            ...(scenario.calculator && {
              boxQuantity: 10,
              boxCalculator: estimate,
            }),
            ...(scenario.assessment && { inspectionRequested: true }),
          })
          .expect(200);

        // Issue the current FINAL quote, through the inspection for Furniture.
        const issueQuote = async (expectedVersion: number) => {
          if (!scenario.assessment) {
            const { body } = await http
              .post(quotes)
              .set(owner)
              .set('Idempotency-Key', randomUUID())
              .send({ expectedVersion })
              .expect(201);
            return body as QuoteViewDto;
          }
          await http
            .post(`${order}/assessment-request`)
            .set(owner)
            .send({ expectedVersion })
            .expect(200);
          // The polling worker resumes after its keyset cursor wraps.
          for (let pass = 0; pass < 3; pass++) {
            const clock = vi
              .spyOn(Date, 'now')
              .mockReturnValue(Date.now() + 11_000);
            try {
              await app.get(DemoAssessmentWorker).runOnce();
            } finally {
              clock.mockRestore();
            }
            const { body } = await http.get(quotes).set(owner).expect(200);
            const active = (body as QuoteViewDto[]).find(
              ({ status }) => status === 'ACTIVE',
            );
            if (active) return active;
          }
          throw new Error('The development assessment did not issue a quote');
        };
        const quote = await issueQuote(
          (saved.body as { order: { version: number } }).order.version,
        );
        expect(quote).toMatchObject({ status: 'ACTIVE', quoteType: 'FINAL' });
        const quotedVersion = quote.baseOrderVersion;
        const accept = (offer: QuoteViewDto) =>
          http
            .post(`${quotes}/${offer.id}/accept`)
            .set(owner)
            .set('Idempotency-Key', randomUUID())
            .send({
              expectedVersion: offer.baseOrderVersion,
              requestHash: offer.requestHash,
              consent: true,
            });

        // A future appointment is not recoverable; accept or reject instead.
        await http
          .post(recover)
          .set(owner)
          .set('Idempotency-Key', randomUUID())
          .send({ expectedVersion: quotedVersion })
          .expect(409)
          .expect(({ body }) =>
            expect(body.error.code).toBe('ORDER_APPOINTMENT_NOT_EXPIRED'),
          );

        await db.query(
          `UPDATE order_stops
              SET window_start_at = now() - interval '2 days',
                  window_end_at = now() - interval '2 days' + interval '2 hours'
            WHERE order_id = $1`,
          [id],
        );
        // The original audit defect: the order cannot be confirmed any more.
        await accept(quote)
          .expect(422)
          .expect(({ body }) =>
            expect(body.error).toMatchObject({
              code: 'DRAFT_VALIDATION_FAILED',
              details: expect.arrayContaining([
                expect.objectContaining({ code: 'WINDOW_IN_PAST' }),
              ]),
            }),
          );

        await http
          .post(recover)
          .set(owner)
          .send({ expectedVersion: quotedVersion })
          .expect(400);
        await http
          .post(recover)
          .set(authorization('other'))
          .set('Idempotency-Key', randomUUID())
          .send({ expectedVersion: quotedVersion })
          .expect(404);
        await http
          .post(recover)
          .set(owner)
          .set('Idempotency-Key', randomUUID())
          .send({ expectedVersion: quotedVersion - 1 })
          .expect(409)
          .expect(({ body }) =>
            expect(body.error.code).toBe('ORDER_VERSION_CONFLICT'),
          );

        // One DRAFT per customer and service: never overwrite another draft.
        const competing = await http
          .post('/v1/orders')
          .set(owner)
          .set('Idempotency-Key', randomUUID())
          .send({ serviceId })
          .expect(201);
        const competingOrder = (
          competing.body as { order: { id: string; version: number } }
        ).order;
        expect(competingOrder.id).not.toBe(id);
        await http
          .post(recover)
          .set(owner)
          .set('Idempotency-Key', randomUUID())
          .send({ expectedVersion: quotedVersion })
          .expect(409)
          .expect(({ body }) =>
            expect(body.error.code).toBe('ORDER_RECOVERY_DRAFT_EXISTS'),
          );
        await http
          .delete(`/v1/orders/${competingOrder.id}`)
          .set(owner)
          .set('Idempotency-Key', randomUUID())
          .query({ expectedVersion: competingOrder.version })
          .expect(204);

        // Concurrent recoveries serialize on the order lock.
        const key = randomUUID();
        const otherKey = randomUUID();
        const send = (
          idempotencyKey: string,
          expectedVersion = quotedVersion,
        ) =>
          http
            .post(recover)
            .set(owner)
            .set('Idempotency-Key', idempotencyKey)
            .send({ expectedVersion });
        const raced = await Promise.all([send(key), send(otherKey)]);
        expect(raced.map(({ status }) => status).sort((x, y) => x - y)).toEqual(
          [200, 409],
        );
        const recovered = raced.find(({ status }) => status === 200)!;
        const winner = raced[0].status === 200 ? key : otherKey;
        expect(recovered.body).toMatchObject({
          id,
          serviceId,
          status: 'DRAFT',
          version: quotedVersion + 1,
        });
        await send(winner).expect(200, recovered.body);
        await send(winner, quotedVersion + 1)
          .expect(409)
          .expect(({ body }) =>
            expect(body.error.code).toBe('IDEMPOTENCY_KEY_CONFLICT'),
          );
        await send(randomUUID(), quotedVersion + 1)
          .expect(409)
          .expect(({ body }) =>
            expect(body.error.code).toBe('ORDER_RECOVERY_NOT_ELIGIBLE'),
          );

        // The withdrawn offer stays in history and can never be accepted.
        const withdrawn = await http
          .get(`${quotes}/${quote.id}`)
          .set(owner)
          .expect(200);
        expect(withdrawn.body).toMatchObject({
          id: quote.id,
          status: 'SUPERSEDED',
          grandTotal: quote.grandTotal,
          requestHash: quote.requestHash,
        });
        await accept(quote).expect(409);
        const stops: { window_start_at: Date | null }[] = await db.query(
          'SELECT window_start_at FROM order_stops WHERE order_id = $1',
          [id],
        );
        expect(stops.length).toBeGreaterThan(0);
        expect(stops.every((stop) => stop.window_start_at === null)).toBe(true);
        const [persisted]: {
          request_config: Record<string, unknown>;
          trip_count: number | null;
        }[] = await db.query(
          `SELECT o.request_config, t.trip_count
             FROM orders o LEFT JOIN order_transport_details t ON t.order_id = o.id
            WHERE o.id = $1`,
          [id],
        );
        expect(persisted.request_config).not.toHaveProperty('demoAssessment');
        expect(persisted.request_config).not.toHaveProperty('pendingWindows');
        if (scenario.assessment) {
          expect(persisted.request_config).toMatchObject({
            inspectionRequested: true,
          });
          expect(persisted.trip_count).toBeNull();
        }
        const history: { action_code: string; order_version: number }[] =
          await db.query(
            `SELECT action_code, order_version FROM order_status_history
              WHERE order_id = $1 AND from_status = 'AWAITING_APPROVAL'
                AND to_status = 'DRAFT'`,
            [id],
          );
        expect(history).toEqual([
          {
            action_code: 'APPOINTMENT_EXPIRED_RECOVERY',
            order_version: quotedVersion + 1,
          },
        ]);
        expect(
          await db.manager.countBy(AuditLogEntity, {
            entityId: id,
            action: 'ORDER_RECOVERED_FOR_RESCHEDULING',
          }),
        ).toBe(1);
        expect(
          await db.manager.countBy(AuditLogEntity, {
            entityId: quote.id,
            action: 'QUOTE_WITHDRAWN_FOR_RESCHEDULING',
          }),
        ).toBe(1);
        const timeline = await http
          .get(`${order}/timeline`)
          .set(owner)
          .expect(200);
        expect(timeline.body).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              fromStatus: 'AWAITING_APPROVAL',
              status: 'DRAFT',
            }),
          ]),
        );

        // New appointment, recalculated FINAL quote and fresh consent.
        const rescheduled = await http
          .patch(order)
          .set(owner)
          .set('Idempotency-Key', randomUUID())
          .send({
            expectedVersion: quotedVersion + 1,
            windows: await futureWindows(5),
          })
          .expect(200);
        const replacement = await issueQuote(
          (rescheduled.body as { order: { version: number } }).order.version,
        );
        expect(replacement.id).not.toBe(quote.id);
        expect(replacement.quoteNo).toBeGreaterThan(quote.quoteNo);
        expect(replacement.requestHash).not.toBe(quote.requestHash);
        const confirmed = await accept(replacement).expect(200);
        expect(confirmed.body).toMatchObject({
          orderId: id,
          status: 'CONFIRMED',
          acceptedQuoteId: replacement.id,
        });
        const history2 = await http.get(quotes).set(owner).expect(200);
        expect(
          (history2.body as QuoteViewDto[]).map(({ id: quoteId, status }) => [
            quoteId,
            status,
          ]),
        ).toEqual(
          expect.arrayContaining([
            [quote.id, 'SUPERSEDED'],
            [replacement.id, 'ACCEPTED'],
          ]),
        );
        expect(history2.body).toHaveLength(2);
      },
      35_000,
    );
  },
);
