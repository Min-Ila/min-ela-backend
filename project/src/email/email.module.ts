import {
  Inject,
  Injectable,
  Module,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import nodemailer from 'nodemailer';
import { z } from 'zod';

const address = z.email().max(254);
const smtpSettings = z.strictObject({
  host: z.hostname(),
  port: z.int().min(1).max(65535),
  mode: z.enum(['IMPLICIT_TLS', 'STARTTLS']),
  user: z.string().min(1),
  password: z.string().min(1),
  from: address,
  portalOrigin: z
    .url({ protocol: /^https$/ })
    .refine((value) => new URL(value).origin === value),
});

export type StaffSmtpSettings = z.input<typeof smtpSettings>;
export const STAFF_SMTP = Symbol('STAFF_SMTP');
export const STAFF_SMTP_SETTINGS = Symbol('STAFF_SMTP_SETTINGS');

const sendDeadlineMs = 15_000;

export function staffSmtpOptions(settings: StaffSmtpSettings) {
  const parsed = smtpSettings.safeParse(settings);
  if (!parsed.success) throw new Error('Invalid Staff SMTP settings');
  const { host, port, user, password, mode } = parsed.data;
  return {
    host,
    port,
    secure: mode === 'IMPLICIT_TLS',
    requireTLS: mode === 'STARTTLS',
    ignoreTLS: false,
    opportunisticTLS: false,
    auth: { user, pass: password },
    forceAuth: true,
    tls: { rejectUnauthorized: true, servername: host, minVersion: 'TLSv1.2' },
    connectionTimeout: 5_000,
    greetingTimeout: 5_000,
    socketTimeout: sendDeadlineMs,
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  } as const;
}

type SmtpMessage = { from: string; to: string; subject: string; text: string };

export interface StaffSmtpTransport {
  settings: StaffSmtpSettings;
  send(
    message: SmtpMessage,
    signal: AbortSignal,
  ): Promise<{ accepted: readonly string[] }>;
}

export interface StaffNodemailer {
  createTransport(options: ReturnType<typeof staffSmtpOptions>): {
    sendMail(
      message: SmtpMessage & { signal: AbortSignal },
    ): Promise<{ accepted?: unknown }>;
  };
}

export function staffNodemailerTransport(
  settings: StaffSmtpSettings,
  mailer: StaffNodemailer = nodemailer,
): StaffSmtpTransport {
  const transporter = mailer.createTransport(staffSmtpOptions(settings));
  return {
    settings,
    async send(message, signal) {
      const result = await transporter.sendMail({ ...message, signal });
      const accepted: unknown = result.accepted;
      return {
        accepted:
          Array.isArray(accepted) &&
          accepted.every((recipient: unknown) => typeof recipient === 'string')
            ? accepted
            : [],
      };
    },
  };
}

@Injectable()
export class StaffEmail {
  constructor(
    @Optional() @Inject(STAFF_SMTP) private readonly smtp?: StaffSmtpTransport,
  ) {}

  invite(to: string, token: string) {
    const settings = this.settings();
    const url = new URL('/onboarding', settings.portalOrigin);
    url.hash = new URLSearchParams({ invitation: token }).toString();
    return this.send({
      from: settings.from,
      to,
      subject: 'Min Ila staff invitation',
      text: `Open this link to begin staff onboarding:\n${url.href}\n\nThis invitation expires 24 hours after issue.`,
    });
  }

  verifyEmail(to: string, code: string) {
    const settings = this.settings();
    if (!/^\d{6}$/.test(code)) throw new Error('Invalid Staff email code');
    return this.send({
      from: settings.from,
      to,
      subject: 'Min Ila staff email verification',
      text: `Your staff email verification code is ${code}.`,
    });
  }

  private settings() {
    const result = smtpSettings.safeParse(this.smtp?.settings);
    if (!result.success)
      throw new ServiceUnavailableException('Staff email is unavailable');
    return result.data;
  }

  private async send(message: SmtpMessage): Promise<'ACCEPTED'> {
    if (!address.safeParse(message.to).success || !this.smtp)
      throw new ServiceUnavailableException('Staff email is unavailable');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), sendDeadlineMs);
    try {
      const result = await this.smtp.send(message, controller.signal);
      if (result.accepted.length === 1 && result.accepted[0] === message.to)
        return 'ACCEPTED';
    } catch {
      // Transport errors can include credentials and message content.
    } finally {
      clearTimeout(timer);
    }
    throw new ServiceUnavailableException('Staff email was not confirmed');
  }
}

@Module({
  providers: [
    StaffEmail,
    {
      provide: STAFF_SMTP,
      inject: [{ token: STAFF_SMTP_SETTINGS, optional: true }],
      useFactory: (settings?: StaffSmtpSettings) =>
        settings ? staffNodemailerTransport(settings) : undefined,
    },
  ],
  exports: [StaffEmail],
})
export class EmailModule {}
