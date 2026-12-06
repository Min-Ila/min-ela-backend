import 'reflect-metadata';
import 'dotenv/config';

import { seedCustomerDemoTax } from './customer-demo-tax.seed.js';
import { isDemoCustomerFlowEnabled } from '../../demo/demo-customer-flow.policy.js';
import { seedDevelopmentPricing } from './pricing-development.seed.js';

async function main(): Promise<void> {
  const [database, ...flags] = process.argv.slice(2);
  if (
    !database ||
    flags.length > 1 ||
    (flags.length === 1 && flags[0] !== '--apply')
  ) {
    throw new Error('Usage: pricing-development.run.js <database> [--apply]');
  }
  const apply = flags[0] === '--apply';
  if (
    process.env.NODE_ENV !== 'development' ||
    !['127.0.0.1', 'localhost', '::1'].includes(process.env.DB_HOST ?? '') ||
    database !== process.env.DB_DATABASE ||
    (database !== 'min_ela' &&
      !/(?:^|[_-])(?:dev|test)(?:$|[_-])/i.test(database))
  ) {
    throw new Error(
      'Use an explicitly named local dev/test database and NODE_ENV=development',
    );
  }
  const { default: source } = await import('../data-source.js');
  try {
    await source.initialize();
    const [target]: { database: string; address: string | null }[] =
      await source.query(
        'SELECT current_database() AS database, host(inet_server_addr()) AS address',
      );
    if (
      target.database !== database ||
      !['127.0.0.1', '::1'].includes(target.address ?? '')
    ) {
      throw new Error(
        'Connected database identity did not match the confirmed local target',
      );
    }
    const result = await source.transaction(async (manager) => {
      if (!apply) await manager.query('SET TRANSACTION READ ONLY');
      const prices = await seedDevelopmentPricing(manager, apply);
      const tax = isDemoCustomerFlowEnabled(process.env)
        ? await seedCustomerDemoTax(manager, apply)
        : undefined;
      return { prices, tax };
    });
    console.table(result.prices);
    if (result.tax) console.table([result.tax]);
    console.log(
      apply
        ? 'Development fixtures committed.'
        : 'Dry run only; no rows changed.',
    );
  } finally {
    if (source.isInitialized) await source.destroy();
  }
}

void main().catch((error: unknown) => {
  // Avoid printing credentials or raw connection configuration.
  console.error(
    error instanceof Error ? error.message : 'Development pricing failed',
  );
  process.exitCode = 1;
});
