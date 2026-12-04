import { randomUUID } from 'node:crypto';
import type { DataSource, EntityManager } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { seedPackages } from '../../../src/database/seeds/packages.seed.js';
import { seedServices } from '../../../src/database/seeds/services.seed.js';
import { Package } from '../../../src/modules/catalog/entities/package.entity.js';
import { Service } from '../../../src/modules/catalog/entities/service.entity.js';
import { PriceRate } from '../../../src/modules/pricing/entities/price-rate.entity.js';
import { TaxRate } from '../../../src/modules/pricing/entities/tax-rate.entity.js';
import { QuoteEntity } from '../../../src/modules/quotes/entities/quote.entity.js';
import { QuoteLineEntity } from '../../../src/modules/quotes/entities/quote-line.entity.js';
import {
  QuoteLineSource,
  QuoteLineType,
  QuoteStatus,
  QuoteType,
} from '../../../src/modules/quotes/quote.enums.js';
import { OrderEntity } from '../../../src/orders/entities/order.entity.js';
import { RoleCode } from '../../../src/roles/role-code.enum.js';
import { RoleEntity } from '../../../src/roles/role.entity.js';
import { UserEntity } from '../../../src/users/user.entity.js';
import { migrateTestDatabase } from '../../support/postgres.js';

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
          orderNumber: 'ORD-QUOTE-' + orderNo,
          serviceId,
          customerId,
          createdBy: customerId,
          // Orders permits several historical orders for a customer and service.
          status: 'AWAITING_APPROVAL' as OrderEntity['status'],
        })
      ).id;
    }

    function quoteFields(
      orderId: string,
      patch: Partial<QuoteEntity> = {},
    ): Partial<QuoteEntity> {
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
      patch: Partial<QuoteLineEntity> = {},
    ): QuoteLineEntity {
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
      patch: Partial<QuoteEntity> = {},
    ) {
      const quoteId = randomUUID();
      await manager.insert(
        QuoteEntity,
        quoteFields(orderId, { ...patch, id: quoteId }),
      );
      return quoteId;
    }

    async function issue(orderId: string, patch?: Partial<QuoteEntity>) {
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
        fn: (manager: EntityManager, base: QuoteLineEntity) => Promise<unknown>,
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
        base: QuoteLineEntity,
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
      const tax = (base: QuoteLineEntity, lineNo: number) =>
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

    it('rolls back and reapplies Quotes without changing existing Orders or Pricing data and with no schema drift', async () => {
      expect(db.getMetadata(QuoteEntity).columns).toHaveLength(27);
      expect(db.getMetadata(QuoteLineEntity).columns).toHaveLength(15);
      expect((await db.driver.createSchemaBuilder().log()).upQueries).toEqual(
        [],
      );

      const orders = await db.manager.count(OrderEntity);
      const prices = await db.manager.count(PriceRate);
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
      ]);
      expect((await db.driver.createSchemaBuilder().log()).upQueries).toEqual(
        [],
      );
    });
  },
);
