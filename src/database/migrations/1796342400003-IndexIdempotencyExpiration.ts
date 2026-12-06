import type { MigrationInterface, QueryRunner } from 'typeorm';

export class IndexIdempotencyExpiration1796342400003 implements MigrationInterface {
  name = 'IndexIdempotencyExpiration1796342400003';

  async up(queryRunner: QueryRunner) {
    await queryRunner.query(
      'CREATE INDEX idx_idempotency_expiration ON idempotency_keys (expires_at, id)',
    );
  }

  async down(): Promise<void> {
    throw new Error('Idempotency expiration index is a forward-only migration');
  }
}
