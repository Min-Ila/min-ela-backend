import 'reflect-metadata';
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { QueryRunner, Repository } from 'typeorm';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

import { validateDatabaseEnv } from '../src/config/env.validation.js';
import { WarehouseEntity } from '../src/inventory/entities/warehouse.entity.js';
import { Area } from '../src/geography/entities/area.entity.js';
import { Governorate } from '../src/geography/entities/governorate.entity.js';
import { DeliveryZone } from '../src/geography/entities/delivery-zone.entity.js';

describe.skipIf(process.env.RUN_WAREHOUSE_TESTS !== '1')(
  'Warehouse database integration',
  () => {
    let ds: DataSource;
    let runner: QueryRunner;
    let repo: Repository<WarehouseEntity>;
    let areaId: string;
    let code: string;

    beforeAll(async () => {
      const env = validateDatabaseEnv(process.env);

      if (
        !['localhost', '127.0.0.1', '::1'].includes(env.DB_HOST) ||
        process.env.NODE_ENV === 'production'
      ) {
        throw new Error('Tests require a local development database');
      }

      ds = new DataSource({
        type: 'postgres',
        host: env.DB_HOST,
        port: env.DB_PORT,
        username: env.DB_USERNAME,
        password: env.DB_PASSWORD,
        database: env.DB_DATABASE,
        entities: [WarehouseEntity, Area, Governorate, DeliveryZone],
        synchronize: false,
        migrationsRun: false,
      });

      await ds.initialize();

      const [area] = await ds.getRepository(Area).find({
        take: 1,
        order: { id: 'ASC' },
      });

      if (!area) {
        throw new Error('No seeded areas found');
      }

      areaId = area.id;

      if (await ds.getRepository(Area).existsBy({ id: '-1' })) {
        throw new Error('Expected missing test area ID');
      }
    });

    beforeEach(async () => {
      runner = ds.createQueryRunner();

      await runner.connect();
      await runner.startTransaction();

      repo = runner.manager.getRepository(WarehouseEntity);

      code =
        'TEST_' +
        randomUUID().replaceAll('-', '').slice(0, 20).toUpperCase();
    });

    afterEach(async () => {
      if (runner?.isTransactionActive) {
        await runner.rollbackTransaction();
      }

      if (runner && !runner.isReleased) {
        await runner.release();
      }
    });

    afterAll(async () => {
      if (ds?.isInitialized) {
        await ds.destroy();
      }
    });

    function create(overrides: Partial<WarehouseEntity> = {}) {
      return repo.save(
        repo.create({
          areaId,
          code,
          name: 'Test warehouse',
          addressLine: 'Test address',
          ...overrides,
        }),
      );
    }

    it('creates a warehouse with generated UUID and area relation', async () => {
      const item = await create();

      expect(item.id).toMatch(/^[a-f0-9-]{36}$/i);
      expect(item.isActive).toBe(false);

      const found = await repo.findOneOrFail({
        where: { id: item.id },
        relations: { area: true },
      });

      expect(found.area.id).toBe(areaId);
    });

    it('rejects duplicate codes', async () => {
      await create();

      await expect(create()).rejects.toMatchObject({
        driverError: {
          code: '23505',
          constraint: 'UQ_warehouses_code',
        },
      });
    });

    it.each([
      [{ areaId: '-1' }, '23503', 'FK_warehouses_area_id'],
      [{ code: 'invalid-code' }, '23514', 'CHK_warehouses_code'],
      [{ name: '   ' }, '23514', 'CHK_warehouses_name'],
      [{ addressLine: '   ' }, '23514', 'CHK_warehouses_address'],
      [{ latitude: '33' }, '23514', 'CHK_warehouses_coordinates'],
      [
        { latitude: '91', longitude: '36' },
        '23514',
        'CHK_warehouses_coordinates',
      ],
      [
        { isActive: true },
        '23514',
        'CHK_warehouses_active_coordinates',
      ],
    ] as const)(
      'rejects invalid data %j',
      async (data, errorCode, constraint) => {
        await expect(create(data)).rejects.toMatchObject({
          driverError: {
            code: errorCode,
            constraint,
          },
        });
      },
    );

    it('rejects changes to the warehouse code', async () => {
      const item = await create();

      await expect(
        repo.update(item.id, { code: 'CHANGED_CODE' }),
      ).rejects.toMatchObject({
        driverError: { code: '23514' },
      });
    });

    it('rejects deletion of an active warehouse', async () => {
      const item = await create({
        isActive: true,
        latitude: '33',
        longitude: '36',
      });

      await expect(repo.delete(item.id)).rejects.toMatchObject({
        driverError: { code: '23514' },
      });
    });

    it('allows deletion of a new inactive warehouse', async () => {
      const item = await create();

      await repo.delete(item.id);

      expect(await repo.findOneBy({ id: item.id })).toBeNull();
    });
  },
);