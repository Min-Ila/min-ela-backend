import AppDataSource from '../data-source.js';

import { seedPackages } from './packages.seed.js';
import { seedServiceComponents } from './service-components.seed.js';
import { seedServices } from './services.seed.js';

async function runSeeds(): Promise<void> {
  try {
    await AppDataSource.initialize();

    console.log('Database connection established.');

    await AppDataSource.transaction(async (manager) => {
      await seedServiceComponents(manager);
      await seedServices(manager);
      await seedPackages(manager);
    });

    console.log('Seeds completed successfully.');
  } catch (error) {
    console.error('Seeding failed:', error);

    process.exitCode = 1;
  } finally {
    if (AppDataSource.isInitialized) {
      await AppDataSource.destroy();
    }
  }
}

void runSeeds();
