import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { z } from 'zod';
import { validStaffSecret } from '../auth/staff-browser.js';

export interface InvitationKeys {
  audience: string;
  currentVersion(): number;
  verifier(version: number): Buffer | undefined;
  delivery(version: number): Buffer | undefined;
  intent(): Buffer | undefined;
}

export const STAFF_INVITATION_KEYS = Symbol('STAFF_INVITATION_KEYS');
export const invitationLifetimeMs = 24 * 60 * 60 * 1000;

const generation = z
  .string()
  .regex(/^[1-9]\d{0,18}$/)
  .refine((value) => BigInt(value) <= 9223372036854775807n);
const bindingSchema = z.strictObject({ id: z.uuid(), generation });
type Binding = z.infer<typeof bindingSchema>;

@Injectable()
export class InvitationCredentials {
  constructor(
    @Optional()
    @Inject(STAFF_INVITATION_KEYS)
    private readonly keys?: InvitationKeys,
  ) {}

  reserve(binding: Binding) {
    const version = this.keys?.currentVersion();
    const { token, verifier } = this.derive(binding, version);
    return {
      verifierKeyVersion: version!,
      verifierDigest: this.digest(verifier, binding, version!, token),
    };
  }

  fingerprint(email: string, phone: string) {
    const key = this.keys?.intent();
    if (key?.length !== 32 || !this.keys?.audience)
      throw new ServiceUnavailableException(
        'Invitation reservation is unavailable',
      );
    return createHmac('sha256', key)
      .update(
        JSON.stringify([
          'min-ila.staff-invitation.intent.v1',
          this.keys.audience,
          email,
          phone,
        ]),
      )
      .digest('hex');
  }

  recover(binding: Binding, version: number, stored: Buffer): string {
    const { token } = this.derive(binding, version);
    if (!this.verify(binding, version, stored, token))
      throw new Error('Invitation verifier mismatch');
    return token;
  }

  parse(token: string) {
    const [id, generation, secret, extra] = token.split('.');
    const binding = bindingSchema.safeParse({ id, generation });
    return extra === undefined &&
      secret &&
      validStaffSecret(secret) &&
      binding.success
      ? binding.data
      : undefined;
  }

  verify(binding: Binding, version: number, stored: Buffer, token: string) {
    const decoded = this.parse(token);
    if (
      decoded?.id !== binding.id ||
      decoded.generation !== binding.generation ||
      stored.length !== 32
    )
      return false;
    const verifier = this.keys?.verifier(version);
    if (verifier?.length !== 32 || !this.keys?.audience)
      throw new ServiceUnavailableException(
        'Invitation verification is unavailable',
      );
    return timingSafeEqual(
      stored,
      this.digest(verifier, binding, version, token),
    );
  }

  private derive(binding: Binding, version: number | undefined) {
    bindingSchema.parse(binding);
    if (
      !version ||
      !Number.isInteger(version) ||
      version < 1 ||
      version > 32767
    )
      throw new ServiceUnavailableException(
        'Invitation delivery is unavailable',
      );
    const delivery = this.keys?.delivery(version);
    const verifier = this.keys?.verifier(version);
    if (
      delivery?.length !== 32 ||
      verifier?.length !== 32 ||
      timingSafeEqual(delivery, verifier) ||
      !this.keys?.audience
    )
      throw new ServiceUnavailableException(
        'Invitation delivery is unavailable',
      );
    const secret = createHmac('sha256', delivery)
      .update(
        JSON.stringify([
          'min-ila.staff-invitation.delivery.v1',
          this.keys.audience,
          version,
          binding.id,
          binding.generation,
        ]),
      )
      .digest('base64url');
    return {
      token: [binding.id, binding.generation, secret].join('.'),
      verifier,
    };
  }

  private digest(
    key: Buffer,
    binding: Binding,
    version: number,
    token: string,
  ) {
    return createHmac('sha256', key)
      .update(
        JSON.stringify([
          'min-ila.staff-invitation.verifier.v1',
          this.keys?.audience,
          version,
          binding.id,
          binding.generation,
          token,
        ]),
      )
      .digest();
  }
}
