import { createHash, type KeyObject } from 'node:crypto';
import { jwtVerify, type JWTPayload } from 'jose';
import { z } from 'zod';
import {
  recoveryApproval,
  type AdminRecoveryAuthority,
  type RecoveryApproval,
} from './admin-recovery.service.js';

type TrustedIssuer = { issuer: string; key: KeyObject };
type SignedClaims = JWTPayload & {
  exp: number;
  iat: number;
  jti: string;
  sub: string;
};
const signedClaim = z.object({
  exp: z.int().positive(),
  iat: z.int().positive(),
  jti: z.string().min(1),
  sub: z.string().min(1),
});
const supportedSubjects = z.array(z.string().min(1)).min(1);

export class SignedAdminRecoveryAuthority implements AdminRecoveryAuthority {
  constructor(
    private readonly approvals: TrustedIssuer & {
      operators: readonly string[];
    },
    private readonly executors: TrustedIssuer & {
      operators: readonly string[];
    },
    private readonly identityReproof: TrustedIssuer,
  ) {
    const issuers = [approvals, executors, identityReproof];
    const keys = issuers.map(({ key }) => {
      if (
        key.type !== 'public' ||
        key.asymmetricKeyType !== 'rsa' ||
        (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
      )
        throw new Error('Invalid Admin recovery key');
      return createHash('sha256')
        .update(key.export({ format: 'der', type: 'spki' }))
        .digest('hex');
    });
    if (
      new Set(keys).size !== issuers.length ||
      new Set(issuers.map(({ issuer }) => issuer)).size !== issuers.length ||
      !supportedSubjects.safeParse(approvals.operators).success ||
      !supportedSubjects.safeParse(executors.operators).success
    )
      throw new Error(
        'Admin recovery requires independent configured authorities',
      );
  }

  async verifyApproval(value: string): Promise<RecoveryApproval> {
    const payload = await this.verify(
      value,
      this.approvals,
      'min-ila:admin-recovery:approval',
    );
    if (!this.approvals.operators.includes(payload.sub))
      throw new Error('Admin recovery approval was denied');
    return recoveryApproval.parse({
      issuer: this.approvals.issuer,
      authorizationId: payload.jti,
      approver: payload.sub,
      userId: payload.user_id,
      subject: payload.provider_subject,
      securityGeneration: payload.security_generation,
      purpose: payload.purpose,
      restoreSuspended: payload.restore_suspended,
      reproofRef: payload.reproof_ref,
      expiresAt: new Date(payload.exp * 1000).toISOString(),
      ceremonyExpiresAt: payload.ceremony_expires_at,
    });
  }

  async verifyExecutor(value: string, fingerprint: string) {
    const payload = await this.verify(
      value,
      this.executors,
      'min-ila:admin-recovery:executor',
    );
    if (
      !this.executors.operators.includes(payload.sub) ||
      payload.purpose !== 'ADMIN_RECOVERY' ||
      payload.approval_fingerprint !== fingerprint
    )
      throw new Error('Admin recovery execution was denied');
    return { operator: payload.sub, expiresAt: new Date(payload.exp * 1000) };
  }

  async verifyIdentityReproof(approval: RecoveryApproval, value: string) {
    const payload = await this.verify(
      value,
      this.identityReproof,
      'min-ila:admin-recovery:reproof',
    );
    if (
      payload.jti !== approval.reproofRef ||
      payload.sub !== approval.userId ||
      payload.provider_subject !== approval.subject ||
      payload.security_generation !== approval.securityGeneration ||
      payload.purpose !== approval.purpose ||
      (payload.restore_suspended ?? false) !== approval.restoreSuspended ||
      payload.provider_control_confirmed !== true ||
      payload.email_reverified !== true ||
      payload.phone_reverified !== true
    )
      throw new Error('Admin recovery identity reproof was denied');
    return new Date(payload.exp * 1000);
  }

  private async verify(
    value: string,
    authority: TrustedIssuer,
    audience: string,
  ) {
    const { payload } = await jwtVerify(value, authority.key, {
      issuer: authority.issuer,
      audience,
      algorithms: ['RS256'],
      maxTokenAge: '15m',
      requiredClaims: ['jti', 'iat', 'exp', 'sub', 'purpose'],
    });
    signedClaim.parse(payload);
    return payload as SignedClaims;
  }
}
