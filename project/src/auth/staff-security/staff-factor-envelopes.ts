import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import {
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { z } from 'zod';

type FactorBinding = {
  factorId: string;
  factorGeneration: string;
} & (
  | { owner: 'user'; userId: string }
  | { owner: 'onboarding'; onboardingId: string; onboardingGeneration: string }
);

export interface StaffMfaKeys {
  current(): { version: number; key: Buffer } | undefined;
  find(version: number): Buffer | undefined;
}
export const STAFF_MFA_KEYS = Symbol('STAFF_MFA_KEYS');

function associatedData(binding: FactorBinding) {
  const ownerId =
    binding.owner === 'user' ? binding.userId : binding.onboardingId;
  const ownerGeneration =
    binding.owner === 'onboarding' ? binding.onboardingGeneration : '';
  if (
    !z.uuid().safeParse(ownerId).success ||
    !z.uuid().safeParse(binding.factorId).success ||
    !positiveGeneration(binding.factorGeneration) ||
    (binding.owner === 'onboarding' && !positiveGeneration(ownerGeneration))
  )
    throw new Error('Invalid MFA factor binding');
  return Buffer.from(
    JSON.stringify([
      'staff-mfa-envelope.v1',
      binding.factorId.toLowerCase(),
      binding.owner,
      ownerId.toLowerCase(),
      ownerGeneration,
      binding.factorGeneration,
    ]),
  );
}

function positiveGeneration(value: string) {
  return /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
}

const nonceSize = 12;
const tagSize = 16;
const maxSecretSize = 128;

// Perform cryptographic work before locking records. The writer rechecks the binding under lock.
@Injectable()
export class StaffFactorEnvelopes {
  constructor(
    @Optional() @Inject(STAFF_MFA_KEYS) private readonly keys?: StaffMfaKeys,
  ) {}

  encrypt(binding: FactorBinding, secret: Buffer) {
    const active = this.keys?.current();
    if (
      !active ||
      !Number.isInteger(active.version) ||
      active.version < 1 ||
      active.version > 32767 ||
      active.key.length !== 32
    )
      throw new ServiceUnavailableException('Staff MFA key is unavailable');
    if (secret.length === 0 || secret.length > maxSecretSize)
      throw new Error('Invalid MFA secret size');
    const nonce = randomBytes(nonceSize);
    const cipher = createCipheriv('aes-256-gcm', active.key, nonce, {
      authTagLength: tagSize,
    });
    cipher.setAAD(associatedData(binding));
    const ciphertext = Buffer.concat([cipher.update(secret), cipher.final()]);
    return {
      secretEnvelope: Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]),
      keyVersion: active.version,
    };
  }

  decrypt(
    binding: FactorBinding,
    keyVersion: number,
    envelope: Buffer,
  ): Buffer {
    const key = this.keys?.find(keyVersion);
    if (!key || key.length !== 32)
      throw new ServiceUnavailableException('Staff MFA key is unavailable');
    if (
      envelope.length <= nonceSize + tagSize ||
      envelope.length > nonceSize + tagSize + maxSecretSize
    )
      throw new Error('Invalid MFA envelope');
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        key,
        envelope.subarray(0, nonceSize),
        { authTagLength: tagSize },
      );
      decipher.setAAD(associatedData(binding));
      decipher.setAuthTag(envelope.subarray(nonceSize, nonceSize + tagSize));
      return Buffer.concat([
        decipher.update(envelope.subarray(nonceSize + tagSize)),
        decipher.final(),
      ]);
    } catch {
      throw new Error('Invalid MFA envelope');
    }
  }
}
