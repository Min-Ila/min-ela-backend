import { createHmac, randomInt, randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BusinessException } from '../common/exceptions/business.exception.js';
import { normalizePhoneNumber } from '../common/utils/phone-number.js';
import { RedisService } from '../redis/redis.service.js';
import { SMS_PROVIDER } from '../sms/sms.constants.js';
import type { SmsProvider } from '../sms/sms-provider.interface.js';
import {
  CHECK_PROOF_CLAIM,
  CLAIM_PROOF,
  FINISH_PROOF_CLAIM,
} from './otp-proof.scripts.js';
import { RESERVE_OTP, VERIFY_OTP, VERIFY_STAFF_OTP } from './otp.scripts.js';

const POLICY = {
  ttl: 300,
  cooldown: 60,
  window: 3600,
  sendLimit: 5,
  globalLimit: 100,
  failLimit: 5,
  proofTtl: 900,
  socialProofTtl: 600,
  proofLeaseMs: 30_000,
} as const;

export interface PhoneClaim {
  readonly proofId: string;
  readonly token: string;
}

export type RegistrationPhoneClaim = PhoneClaim;

export interface StaffContactOtp {
  purpose: 'EMAIL' | 'PHONE';
  onboardingId: string;
  generation: string;
  browserId: string;
  subject: string;
  loginAttemptId: string;
  contact: string;
  expiresAt: number;
}

export interface SocialOtpSession {
  tokenBinding: string;
  tokenExpiresAt: number;
}

interface ContactOtpContext {
  userId: string;
  operationId: string;
  currentPhone: string;
  accountRevision: string;
}

export type ContactOtpBinding = ContactOtpContext &
  (
    | {
        purpose:
          'PHONE_CHANGE_CURRENT' | 'PHONE_CHANGE_NEW' | 'PHONE_RECOVERY_NEW';
        newPhone: string;
        social?: SocialOtpSession;
      }
    | {
        purpose: 'EMAIL_SYNC_CURRENT';
        targetEmail: string;
        social: SocialOtpSession;
      }
  );

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

type SendResult =
  | { status: 'sent'; expiresAt: string; resendAfterSeconds: number }
  | { status: 'already_verified' };

@Injectable()
export class OtpService {
  private readonly logger = new Logger(OtpService.name);
  private readonly secret: Buffer;
  private readonly prefix: string;

  constructor(
    config: ConfigService,
    private readonly redis: RedisService,
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
  ) {
    const secret = config.getOrThrow<string>('OTP_HMAC_SECRET');
    if (secret.length !== 64 || !/^[0-9a-f]{64}$/i.test(secret)) {
      throw new Error('Invalid OTP_HMAC_SECRET');
    }
    this.secret = Buffer.from(secret, 'hex');
    this.prefix = `min-ela:otp:registration:v1:${this.digest('namespace')}`;
  }

  // auth0Id must come from the verified JWT, never from a request DTO.
  async sendRegistrationOtp(
    auth0Id: string,
    input: string,
  ): Promise<SendResult> {
    return this.send(auth0Id, input);
  }

  async sendStaffContactOtp(
    input: StaffContactOtp,
    email?: (contact: string, code: string) => Promise<unknown>,
  ) {
    const { prefix, binding, contact, subject } = this.staffContext(input);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const ttl = Math.min(
      POLICY.ttl,
      Math.floor((input.expiresAt - Date.now()) / 1000),
    );
    if (ttl <= 0) throw this.invalidCode();
    const challenge = `${prefix}:challenge:${binding}`;
    const keys = [
      challenge,
      `${prefix}:unused:proof:${binding}`,
      `${prefix}:cooldown:subject:${subject}`,
      `${prefix}:cooldown:contact:${contact}`,
      `${prefix}:sends:subject:${subject}`,
      `${prefix}:sends:contact:${contact}`,
      `${prefix}:sends:global`,
      `${prefix}:verify:subject:${subject}`,
      `${prefix}:unused:failure:${binding}`,
      `${prefix}:unused:claim:${binding}`,
      `${prefix}:attempts:${binding}`,
    ];
    const result = await this.redisOperation(() =>
      this.redis
        .getClient()
        .eval(
          RESERVE_OTP,
          keys.length,
          ...keys,
          contact,
          this.digest('staff-code', binding, code),
          ttl,
          POLICY.cooldown,
          POLICY.window,
          POLICY.sendLimit,
          POLICY.globalLimit,
          10,
          '0',
        ),
    );
    if (result === 'cooldown' || result === 'limited') throw this.rateLimit();
    if (result !== 'reserved') throw this.unavailable();
    try {
      if (input.purpose === 'EMAIL') {
        if (!email) throw this.unavailable();
        await email(input.contact, code);
      } else {
        await this.sms.sendOtp(normalizePhoneNumber(input.contact), code);
      }
    } catch {
      throw this.unavailable();
    }
    return { resendAfterSeconds: POLICY.cooldown };
  }

  async verifyStaffContactOtp(input: StaffContactOtp, code: string) {
    if (!/^\d{6}$/.test(code) || Date.now() >= input.expiresAt)
      throw this.invalidCode();
    const { prefix, binding, subject } = this.staffContext(input);
    const result = await this.redisOperation(() =>
      this.redis
        .getClient()
        .eval(
          VERIFY_STAFF_OTP,
          3,
          `${prefix}:challenge:${binding}`,
          `${prefix}:attempts:${binding}`,
          `${prefix}:verify:subject:${subject}`,
          this.digest('staff-code', binding, code),
        ),
    );
    if (result === 0) throw this.invalidCode();
    if (result === -1) throw this.rateLimit();
    if (
      typeof result !== 'number' ||
      !Number.isSafeInteger(result) ||
      result < 0
    )
      throw this.unavailable();
    return { expiresAt: Math.min(result, input.expiresAt) };
  }

  private staffContext(input: StaffContactOtp) {
    return {
      prefix: `${this.prefix}:staff:${input.purpose.toLowerCase()}`,
      binding: this.digest(
        'staff-binding',
        input.purpose,
        input.onboardingId,
        input.generation,
        input.browserId,
        input.subject,
        input.loginAttemptId,
        input.contact,
        String(input.expiresAt),
      ),
      contact: this.digest('staff-contact', input.purpose, input.contact),
      subject: this.digest('staff-subject', input.purpose, input.subject),
    };
  }

  async send(
    auth0Id: string,
    input: string,
    binding?: ContactOtpBinding,
  ): Promise<SendResult> {
    const phone = normalizePhoneNumber(input);
    const context = this.context(auth0Id, phone, binding);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(Date.now() + POLICY.ttl * 1000).toISOString();
    const keys = [
      context.challenge,
      context.proof,
      context.subjectCooldown,
      context.phoneCooldown,
      context.subjectSends,
      context.phoneSends,
      `${this.prefix}:sends:global`,
      context.subjectFailures,
      context.phoneFailures,
      context.claim,
    ];
    const result = await this.redisOperation(() =>
      this.redis
        .getClient()
        .eval(
          RESERVE_OTP,
          keys.length,
          ...keys,
          context.phoneTag,
          this.codeDigest(auth0Id, phone, code, context.operationTag),
          POLICY.ttl,
          POLICY.cooldown,
          POLICY.window,
          POLICY.sendLimit,
          POLICY.globalLimit,
          POLICY.failLimit,
          binding ? '0' : '1',
        ),
    );
    if (result === 'already_verified') return { status: 'already_verified' };
    if (result === 'cooldown')
      throw new BusinessException(
        'OTP_RESEND_COOLDOWN',
        'Please wait before requesting another code',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    if (result === 'limited') throw this.rateLimit();
    if (result !== 'reserved') throw this.unavailable();

    // Reserve BEFORE contacting the provider. On timeout, keep the challenge
    // and counters: delivery may have happened. Never retry SMS automatically.
    try {
      await this.sms.sendOtp(phone, code);
    } catch {
      this.logger.warn('OTP SMS provider did not confirm acceptance');
      throw this.unavailable();
    }
    return { status: 'sent', expiresAt, resendAfterSeconds: POLICY.cooldown };
  }

  async verifyRegistrationOtp(
    auth0Id: string,
    input: string,
    code: string,
  ): Promise<void> {
    return this.verify(auth0Id, input, code);
  }

  async verify(
    auth0Id: string,
    input: string,
    code: string,
    binding?: ContactOtpBinding,
  ): Promise<void> {
    const phone = normalizePhoneNumber(input);
    const context = this.context(auth0Id, phone, binding);
    if (
      typeof code !== 'string' ||
      code.length !== 6 ||
      !/^[0-9]{6}$/.test(code)
    ) {
      throw this.invalidCode();
    }
    const keys = [
      context.challenge,
      context.proof,
      context.subjectFailures,
      context.phoneFailures,
      context.verifiedCode,
    ];
    const result = await this.redisOperation(() =>
      this.redis
        .getClient()
        .eval(
          VERIFY_OTP,
          keys.length,
          ...keys,
          context.phoneTag,
          this.codeDigest(auth0Id, phone, code, context.operationTag),
          POLICY.failLimit,
          POLICY.window,
          binding?.social ? POLICY.socialProofTtl : POLICY.proofTtl,
          randomUUID(),
          binding?.social
            ? Math.floor(binding.social.tokenExpiresAt * 1000)
            : 0,
          binding?.purpose === 'EMAIL_SYNC_CURRENT' ? '1' : '0',
        ),
    );
    if (result === 'verified') return;
    if (result === 'limited') throw this.rateLimit();
    if (result === 'invalid') throw this.invalidCode();
    throw this.unavailable();
  }

  // Short-lived registration evidence, not an account or a login session.
  async hasVerifiedRegistrationPhone(
    auth0Id: string,
    input: string,
  ): Promise<boolean> {
    return this.hasProof(auth0Id, input);
  }

  async hasProof(auth0Id: string, input: string, binding?: ContactOtpBinding) {
    const context = this.context(auth0Id, normalizePhoneNumber(input), binding);
    const proof = await this.redisOperation(() =>
      this.redis.getClient().get(context.proof),
    );
    return (
      (!binding && proof === context.phoneTag) ||
      proof?.startsWith(`${context.phoneTag}:`) === true
    );
  }

  async claimRegistrationPhone(
    auth0Id: string,
    input: string,
    attemptId: string,
  ): Promise<RegistrationPhoneClaim> {
    return this.claim(auth0Id, input, attemptId);
  }

  async claim(
    auth0Id: string,
    input: string,
    attemptId: string,
    binding?: ContactOtpBinding,
  ): Promise<PhoneClaim> {
    const context = this.context(auth0Id, normalizePhoneNumber(input), binding);
    const attemptTag = this.attemptTag(attemptId);
    const result = await this.redisOperation(() =>
      this.redis
        .getClient()
        .eval(
          CLAIM_PROOF,
          2,
          context.proof,
          context.claim,
          context.phoneTag,
          randomUUID(),
          attemptTag,
          randomUUID(),
          POLICY.proofLeaseMs,
          binding ? '0' : '1',
        ),
    );
    if (result === 'missing') {
      throw new BusinessException(
        'PHONE_VERIFICATION_REQUIRED',
        'Phone verification is required',
        HttpStatus.FORBIDDEN,
      );
    }
    if (result === 'busy') {
      throw new BusinessException(
        'PHONE_VERIFICATION_IN_USE',
        'Phone verification is in use',
        HttpStatus.CONFLICT,
      );
    }
    if (!Array.isArray(result) || result.length !== 2) throw this.unavailable();
    const [proofId, token]: unknown[] = result;
    if (
      typeof proofId !== 'string' ||
      typeof token !== 'string' ||
      !uuid.test(proofId) ||
      !uuid.test(token)
    ) {
      throw this.unavailable();
    }
    return { proofId, token };
  }

  async assertRegistrationPhoneClaim(
    auth0Id: string,
    input: string,
    attemptId: string,
    claim: RegistrationPhoneClaim,
  ): Promise<void> {
    return this.assertClaims(auth0Id, attemptId, [{ phone: input, claim }]);
  }

  async assertClaims(
    auth0Id: string,
    attemptId: string,
    proofs: readonly {
      phone: string;
      binding?: ContactOtpBinding;
      claim: PhoneClaim;
    }[],
  ): Promise<void> {
    if (proofs.length === 0) throw new Error('A phone claim is required');
    const attemptTag = this.attemptTag(attemptId);
    const keys: string[] = [];
    const expected: string[] = [];
    for (const { phone, binding, claim } of proofs) {
      const context = this.context(
        auth0Id,
        normalizePhoneNumber(phone),
        binding,
      );
      keys.push(context.proof, context.claim);
      expected.push(
        `${context.phoneTag}:${claim.proofId}`,
        `${attemptTag}:${claim.token}`,
      );
    }
    const result = await this.redisOperation(() =>
      this.redis
        .getClient()
        .eval(CHECK_PROOF_CLAIM, keys.length, ...keys, ...expected),
    );
    if (result === 'valid') return;
    if (result === 'stale') {
      throw new BusinessException(
        'PHONE_VERIFICATION_REQUIRED',
        'Phone verification is required',
        HttpStatus.FORBIDDEN,
      );
    }
    throw this.unavailable();
  }

  // Use 'release' after a definite rollback, and 'consume' after a confirmed commit.
  async finishRegistrationPhoneClaim(
    auth0Id: string,
    input: string,
    attemptId: string,
    claim: RegistrationPhoneClaim,
    action: 'release' | 'consume',
  ): Promise<boolean> {
    return this.finishClaim(auth0Id, input, attemptId, claim, action);
  }

  async finishClaim(
    auth0Id: string,
    input: string,
    attemptId: string,
    claim: PhoneClaim,
    action: 'release' | 'consume',
    binding?: ContactOtpBinding,
  ): Promise<boolean> {
    const context = this.context(auth0Id, normalizePhoneNumber(input), binding);
    const attemptTag = this.attemptTag(attemptId);
    const result = await this.redisOperation(() =>
      this.redis
        .getClient()
        .eval(
          FINISH_PROOF_CLAIM,
          3,
          context.proof,
          context.claim,
          context.verifiedCode,
          `${context.phoneTag}:${claim.proofId}`,
          `${attemptTag}:${claim.token}`,
          action,
        ),
    );
    if (result === 'finished') return true;
    if (result === 'stale') return false;
    throw this.unavailable();
  }

  private attemptTag(attemptId: string): string {
    if (!uuid.test(attemptId))
      throw new Error('Invalid server provisioning attempt ID');
    return this.digest('provisioning-attempt', attemptId);
  }

  private context(auth0Id: string, phone: string, binding?: ContactOtpBinding) {
    if (
      typeof auth0Id !== 'string' ||
      !auth0Id ||
      auth0Id.length > 255 ||
      auth0Id.trim() !== auth0Id
    ) {
      throw new BusinessException(
        'AUTHENTICATION_REQUIRED',
        'Authentication is required',
        HttpStatus.UNAUTHORIZED,
      );
    }
    const subjectTag = this.digest('subject', auth0Id);
    const phoneTag = this.digest('phone', phone);
    // Preserve the existing registration namespace and counters during rollout.
    const operationTag =
      binding &&
      this.digest(
        'contact-operation',
        binding.purpose,
        auth0Id,
        binding.userId,
        binding.operationId,
        binding.currentPhone,
        binding.purpose === 'EMAIL_SYNC_CURRENT'
          ? binding.targetEmail
          : binding.newPhone,
        binding.accountRevision,
        phone,
        ...(binding.social ? [binding.social.tokenBinding] : []),
      );
    const evidenceKey = operationTag ? `contact:${operationTag}` : subjectTag;
    return {
      phoneTag,
      operationTag,
      challenge: `${this.prefix}:challenge:${evidenceKey}`,
      verifiedCode: `${this.prefix}:verified-code:${evidenceKey}`,
      proof: `${this.prefix}:proof:${evidenceKey}`,
      claim: `${this.prefix}:claim:${evidenceKey}`,
      subjectCooldown: `${this.prefix}:cooldown:subject:${subjectTag}`,
      phoneCooldown: `${this.prefix}:cooldown:phone:${phoneTag}`,
      subjectSends: `${this.prefix}:sends:subject:${subjectTag}`,
      phoneSends: `${this.prefix}:sends:phone:${phoneTag}`,
      subjectFailures: `${this.prefix}:failures:subject:${subjectTag}`,
      phoneFailures: `${this.prefix}:failures:phone:${phoneTag}`,
    };
  }

  private codeDigest(
    auth0Id: string,
    phone: string,
    code: string,
    operationTag?: string,
  ) {
    return operationTag
      ? this.digest('contact-code', operationTag, code)
      : this.digest('code', auth0Id, phone, code);
  }

  private digest(label: string, ...parts: string[]): string {
    return createHmac('sha256', this.secret)
      .update(JSON.stringify([label, ...parts]))
      .digest('hex');
  }

  private async redisOperation<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      this.logger.error('OTP Redis operation failed');
      throw this.unavailable();
    }
  }

  private invalidCode(): BusinessException {
    return new BusinessException(
      'INVALID_OR_EXPIRED_OTP',
      'Invalid or expired verification code',
      HttpStatus.BAD_REQUEST,
    );
  }

  private rateLimit(): BusinessException {
    return new BusinessException(
      'OTP_RATE_LIMIT_EXCEEDED',
      'Too many verification requests or attempts',
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  private unavailable(): BusinessException {
    return new BusinessException(
      'OTP_SERVICE_UNAVAILABLE',
      'Phone verification is temporarily unavailable',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}
