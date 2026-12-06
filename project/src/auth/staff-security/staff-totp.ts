import {
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { generateSecret, generateURI, verify } from 'otplib';

export const STAFF_TOTP_LIBRARY = Symbol('STAFF_TOTP_LIBRARY');

const parameters = {
  strategy: 'totp',
  algorithm: 'sha1',
  digits: 6,
  period: 30,
} as const;
type TotpParameters = typeof parameters;

// The deployment adapter supplies the approved otplib functional API.
export interface StaffTotpLibrary {
  generateSecret(): string;
  generateURI(
    options: TotpParameters & { issuer: string; label: string; secret: string },
  ): string;
  verify(
    options: TotpParameters & {
      secret: string;
      token: string;
      epoch: number;
      epochTolerance: 0;
    },
  ): Promise<{ valid: boolean }>;
}

export const staffTotpLibrary: StaffTotpLibrary = {
  generateSecret,
  generateURI,
  verify,
};

@Injectable()
export class StaffTotp {
  constructor(
    @Optional()
    @Inject(STAFF_TOTP_LIBRARY)
    private readonly library?: StaffTotpLibrary,
  ) {}

  setup() {
    const library = this.authority();
    const secret = library.generateSecret();
    if (!/^[A-Z2-7]{26,128}$/.test(secret))
      throw new Error('Invalid generated Staff TOTP secret');
    return {
      secret: Buffer.from(secret, 'ascii'),
      setupUri: library.generateURI({
        ...parameters,
        issuer: 'Min Ila Staff',
        label: 'Staff',
        secret,
      }),
    };
  }

  async matchingStep(secret: Buffer, token: string, now: Date) {
    const library = this.authority();
    const text = secret.toString('latin1');
    if (!/^[A-Z2-7]{26,128}$/.test(text) || !/^\d{6}$/.test(token)) return null;
    if (!Number.isFinite(now.getTime()) || now.getTime() < 0) return null;
    const current = Math.floor(now.getTime() / 30_000);
    const steps = [current - 1, current, current + 1].filter(
      (step) => step >= 0,
    );
    const matches = await Promise.all(
      steps.map(async (step) => {
        const result = await library.verify({
          ...parameters,
          secret: text,
          token,
          epoch: step * parameters.period,
          epochTolerance: 0,
        });
        return result.valid === true ? String(step) : null;
      }),
    );
    const valid = matches.filter((step): step is string => step !== null);
    return valid.length === 1 ? valid[0] : null;
  }

  private authority() {
    if (!this.library)
      throw new ServiceUnavailableException('Staff TOTP is unavailable');
    return this.library;
  }
}
