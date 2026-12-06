import type { MigrationInterface, QueryRunner } from 'typeorm';

export class IndexIdempotencyExpiration1796342400003 implements MigrationInterface {
  name = 'IndexIdempotencyExpiration1796342400003';

  async up(queryRunner: QueryRunner) {
    await queryRunner.query(
      'CREATE INDEX idx_idempotency_expiration ON idempotency_keys (expires_at, id)',
    );
  }

  // Supports cleanup ordered by (expires_at, id). Dropping it only slows
  // cleanup, so a release rollback may revert it without data loss.
  async down(queryRunner: QueryRunner) {
    await queryRunner.query('DROP INDEX idx_idempotency_expiration');
  }
}
