import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ManagementClient } from 'auth0';
import { describe, expect, it, vi } from 'vitest';
import {
  StaffTotp,
  type StaffTotpLibrary,
} from '../../../project/src/auth/staff-security/staff-totp.js';
import { StaffAuth0Management } from '../../../project/src/auth0/staff-auth0-management.js';
import {
  StaffEmail,
  staffNodemailerTransport,
  type StaffNodemailer,
} from '../../../project/src/email/email.module.js';

describe.skipIf(process.env.STAFF_TEST_ADAPTER_DEPENDENCIES !== '1')(
  'Pinned TOTP library verification',
  () => {
    it.each([
      [59, '287082'],
      [1111111109, '081804'],
      [1111111111, '050471'],
      [1234567890, '005924'],
      [2000000000, '279037'],
      [20000000000, '353130'],
    ] as const)(
      'checks the six-digit SHA-1 form of RFC 6238 Appendix B at %s',
      async (epoch, code) => {
        const dependency = 'otplib';
        const library = (await import(dependency)) as StaffTotpLibrary;
        const secret = Buffer.from('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
        const now = new Date(epoch * 1000);
        const totp = new StaffTotp(library);
        await expect(totp.matchingStep(secret, code, now)).resolves.toBe(
          String(Math.floor(epoch / 30)),
        );
        await expect(
          totp.matchingStep(secret, code, new Date(now.getTime() + 60_000)),
        ).resolves.toBeNull();
      },
    );
  },
);

describe.skipIf(process.env.STAFF_TEST_SMTP_PORT === undefined)(
  'Staff SMTP loopback TLS',
  () => {
    function settings() {
      const port = Number(process.env.STAFF_TEST_SMTP_PORT);
      const mode = process.env.STAFF_TEST_SMTP_MODE;
      const user = process.env.STAFF_TEST_SMTP_USER,
        password = process.env.STAFF_TEST_SMTP_PASSWORD;
      if (
        !Number.isInteger(port) ||
        port <= 1024 ||
        port > 65535 ||
        (mode !== 'IMPLICIT_TLS' && mode !== 'STARTTLS') ||
        !user ||
        !password
      )
        throw new Error(
          'Staff SMTP fixture must be explicitly configured on a dedicated loopback port',
        );
      return {
        host: 'localhost',
        port,
        mode,
        user,
        password,
        from: 'staff@example.test',
        portalOrigin: 'https://staff.example.test',
      } as const;
    }

    it('requires the trusted fixture certificate and authenticated SMTP before accepting either template', async () => {
      const dependency = 'nodemailer';
      const { default: mailer } = (await import(dependency)) as {
        default: StaffNodemailer;
      };
      const config = settings();
      const email = new StaffEmail(staffNodemailerTransport(config, mailer));
      // The fixture captures only example.test traffic and has no relay.
      await expect(
        email.invite('invite@example.test', 'fixture-token'),
      ).resolves.toBe('ACCEPTED');
      await expect(
        email.verifyEmail('proof@example.test', '123456'),
      ).resolves.toBe('ACCEPTED');
      const refused = new StaffEmail(
        staffNodemailerTransport({ ...config, password: randomUUID() }, mailer),
      );
      await expect(
        refused.verifyEmail('proof@example.test', '123456'),
      ).rejects.toThrow('Staff email was not confirmed');
    });
  },
);

describe('Staff Auth0 SDK transport fixture', () => {
  it('reconciles a lost create response by exact SDK read-back without repeating provisioning', async () => {
    const id = randomUUID(),
      domain = 'staff-auth.example.test',
      email = 'staff@example.test';
    const userId = `staff-${id}`,
      subject = `auth0|${userId}`;
    let created = false;
    const fixture = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      expect(url.origin).toBe(`https://${domain}`);
      if (init?.method === 'POST' && url.pathname.endsWith('/users')) {
        expect(created).toBe(false);
        const requestBody = init.body;
        assert(typeof requestBody === 'string');
        const body = JSON.parse(requestBody);
        expect(body).toMatchObject({
          connection: 'staff-db',
          user_id: userId,
          email,
          verify_email: false,
        });
        created = true;
        throw new Error('Fixture disconnect after commit');
      }
      expect(decodeURIComponent(url.pathname)).toBe(`/api/v2/users/${subject}`);
      if (!created)
        return Response.json(
          { statusCode: 404, error: 'Not Found' },
          { status: 404 },
        );
      return Response.json({
        user_id: subject,
        email,
        blocked: false,
        app_metadata: { min_ila_staff_onboarding: id },
        identities: [
          {
            user_id: userId,
            provider: 'auth0',
            connection: 'staff-db',
            isSocial: false,
          },
        ],
      });
    });
    const client = new ManagementClient({
      domain,
      token: 'fixture-only',
      fetch: fixture,
      maxRetries: 0,
    });
    const adapter = new StaffAuth0Management(
      {
        domain,
        managementClientId: 'fixture-service',
        managementClientSecret: 'unused',
        staffClientId: 'staff-client',
        staffConnection: 'staff-db',
      },
      client,
    );
    await expect(adapter.provision(id, email)).rejects.toMatchObject({
      status: 503,
    });
    await expect(adapter.provision(id, email)).resolves.toEqual({
      subject,
      clientId: 'staff-client',
      connection: 'staff-db',
    });
    expect(
      fixture.mock.calls.filter(([, request]) => request?.method === 'POST'),
    ).toHaveLength(1);
  });
});
