import { QueryFailedError, type DataSource, type EntityManager } from 'typeorm';

export function postgresCode(error: unknown): string | undefined {
  if (!(error instanceof QueryFailedError)) return;
  const { driverError } = error;
  if (
    driverError &&
    'code' in driverError &&
    typeof driverError.code === 'string'
  )
    return driverError.code;
}

export async function staffTransaction<T>(
  db: DataSource,
  work: (manager: EntityManager) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction('READ COMMITTED', work);
    } catch (error) {
      const code = postgresCode(error);
      if (attempt === 3 || (code !== '40001' && code !== '40P01')) throw error;
    }
  }
}

export async function staffDatabaseTime(manager: EntityManager) {
  const [{ now }]: { now: Date }[] = await manager.query(
    'SELECT clock_timestamp() AS now',
  );
  return now;
}
