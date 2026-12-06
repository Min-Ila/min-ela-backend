import {
  Unique,
  Check,
  Column,
  Entity,
  JoinColumn,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';

import { AuthAccountSecurityEntity } from './auth-account-security.entity.js';

@Entity('auth_sessions')
@Index('idx_auth_sessions_live', ['userId', 'id'], {
  where: 'revoked_at IS NULL',
})
@Check(
  'chk_auth_sessions_1',
  `octet_length(token_hash) = 32 AND security_generation > 0 AND factor_generation > 0
        AND btrim(provider_client_id) <> '' AND btrim(provider_connection) <> ''`,
)
@Check(
  'chk_auth_sessions_2',
  `assured_at <= admitted_at AND admitted_at <= last_activity_at
        AND admitted_at < assurance_expires_at AND assurance_expires_at <= assured_at + interval '8 hours'
        AND admitted_at < expires_at AND expires_at <= admitted_at + interval '8 hours'
        AND last_activity_at < least(assurance_expires_at, expires_at)`,
)
@Check(
  'chk_auth_sessions_3',
  `(revoked_at IS NULL AND revoke_reason_code IS NULL) OR
        (revoked_at IS NOT NULL AND revoke_reason_code IS NOT NULL AND revoked_at >= admitted_at
         AND revoke_reason_code IN ('LOGOUT','SECURITY_RISK','POLICY_VIOLATION','EMPLOYMENT_ENDED',
           'ROLE_CHANGE','ASSIGNMENT_CHANGE','PROVIDER_DRIFT','EMERGENCY_RECOVERY','FACTOR_REPLACED','ACCOUNT_CHANGED'))`,
)
@Unique('auth_sessions_token_hash_key', ['tokenHash'])
export class AuthSessionEntity {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'auth_sessions_pkey',
  })
  id!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'token_hash', type: 'bytea' })
  tokenHash!: Buffer;

  @Column({ name: 'security_generation', type: 'bigint' })
  securityGeneration!: string;

  @Column({ name: 'factor_generation', type: 'bigint' })
  factorGeneration!: string;

  @Column({ name: 'provider_client_id', type: 'varchar', length: 255 })
  providerClientId!: string;

  @Column({ name: 'provider_connection', type: 'varchar', length: 255 })
  providerConnection!: string;

  @Column({ name: 'admitted_at', type: 'timestamptz' })
  admittedAt!: Date;

  @Column({ name: 'assured_at', type: 'timestamptz' })
  assuredAt!: Date;

  @Column({ name: 'assurance_expires_at', type: 'timestamptz' })
  assuranceExpiresAt!: Date;

  @Column({ name: 'last_activity_at', type: 'timestamptz' })
  lastActivityAt!: Date;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt!: Date;

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt!: Date | null;

  @Column({
    name: 'revoke_reason_code',
    type: 'varchar',
    length: 50,
    nullable: true,
  })
  revokeReasonCode!: string | null;

  @ManyToOne(() => AuthAccountSecurityEntity, {
    nullable: false,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'userId',
    foreignKeyConstraintName: 'fk_auth_sessions_security',
  })
  security!: Relation<AuthAccountSecurityEntity>;
}
