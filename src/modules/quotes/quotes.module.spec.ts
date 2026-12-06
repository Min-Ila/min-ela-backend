import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm';
import { describe, expect, it } from 'vitest';

import { AuditModule } from '../../audit/audit.module.js';
import { GeographyModule } from '../../geography/geography.module.js';
import { IdempotencyModule } from '../../idempotency/idempotency.module.js';
import { OrdersModule } from '../../orders/orders.module.js';
import { OrderQuoteReader } from '../../orders/services/order-quote-reader.js';
import { PricingModule } from '../pricing/pricing.module.js';
import { DevelopmentQuoteIssuancePolicy } from './development-quote-issuance-policy.js';
import {
  QUOTE_ISSUANCE_POLICY,
  QUOTE_ORDER_SOURCE,
} from './furniture-quote.contract.js';
import { FurnitureQuoteIssuance } from './furniture-quote-issuance.js';
import { QuoteLineEntity } from './entities/quote-line.entity.js';
import { QuoteEntity } from './entities/quote.entity.js';
import { QuotesModule } from './quotes.module.js';
import { OrderRecoveryController } from './controllers/order-recovery.controller.js';
import { QuotesController } from './controllers/quotes.controller.js';
import { OrderRecoveryService } from './services/order-recovery.service.js';
import { QuotesService } from './services/quotes.service.js';

describe('QuotesModule', () => {
  it('imports the owning modules required by quote issuance', () => {
    const imports = Reflect.getMetadata('imports', QuotesModule) as unknown[];

    expect(imports).toEqual(
      expect.arrayContaining([
        OrdersModule,
        GeographyModule,
        PricingModule,
        AuditModule,
        IdempotencyModule,
      ]),
    );

    const typeOrmFeature = imports.find(
      (item) =>
        typeof item === 'object' &&
        item !== null &&
        'module' in item &&
        item.module === TypeOrmModule,
    ) as { providers?: unknown[] } | undefined;

    expect(typeOrmFeature?.providers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ provide: getRepositoryToken(QuoteEntity) }),
        expect.objectContaining({
          provide: getRepositoryToken(QuoteLineEntity),
        }),
      ]),
    );
  });

  it('binds Orders and the development policy to the quote contracts', () => {
    const providers = Reflect.getMetadata(
      'providers',
      QuotesModule,
    ) as unknown[];

    expect(providers).toContain(FurnitureQuoteIssuance);
    expect(providers).toContainEqual({
      provide: QUOTE_ORDER_SOURCE,
      useExisting: OrderQuoteReader,
    });
    expect(providers).toContainEqual({
      provide: QUOTE_ISSUANCE_POLICY,
      useClass: DevelopmentQuoteIssuancePolicy,
    });
  });

  it('registers the customer quote controllers and query/command services', () => {
    expect(Reflect.getMetadata('controllers', QuotesModule)).toEqual([
      QuotesController,
      OrderRecoveryController,
    ]);
    const providers = Reflect.getMetadata(
      'providers',
      QuotesModule,
    ) as unknown[];
    expect(providers).toContain(QuotesService);
    expect(providers).toContain(OrderRecoveryService);
  });

  it('exports the quote application services', () => {
    expect(Reflect.getMetadata('exports', QuotesModule)).toEqual([
      FurnitureQuoteIssuance,
      QuotesService,
    ]);
  });
});
