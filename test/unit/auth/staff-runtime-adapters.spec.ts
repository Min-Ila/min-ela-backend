import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmdirSync, rmSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import tls from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateSync } from 'otplib';
import {
  StaffTotp,
  staffTotpLibrary,
} from '../../../project/src/auth/staff-security/staff-totp.js';
import {
  StaffEmail,
  staffNodemailerTransport,
  type StaffSmtpSettings,
} from '../../../project/src/email/email.module.js';

describe('actual otplib Staff authority', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  const totp = new StaffTotp(staffTotpLibrary);
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])(
    'verifies RFC 6238 SHA1 at epoch %s and the six-digit operational form',
    async (epoch, rfcCode) => {
      expect(generateSync({ secret, digits: 8, epoch })).toBe(rfcCode);
      const step = Math.floor(epoch / 30);
      const code = rfcCode.slice(-6);
      for (const offset of [-30, 0, 30]) {
        await expect(
          totp.matchingStep(
            Buffer.from(secret),
            code,
            new Date((epoch + offset) * 1000),
          ),
        ).resolves.toBe(String(step));
      }
      await expect(
        totp.matchingStep(
          Buffer.from(secret),
          code,
          new Date((epoch + 60) * 1000),
        ),
      ).resolves.toBeNull();
    },
  );

  it('generates setup material and rejects malformed codes and non-ASCII seeds', async () => {
    const setup = totp.setup();
    const uri = new URL(setup.setupUri);
    expect(uri.protocol).toBe('otpauth:');
    expect(uri.hostname).toBe('totp');
    expect(uri.searchParams.get('secret')).toBe(setup.secret.toString('ascii'));
    const now = new Date();
    await expect(
      totp.matchingStep(setup.secret, '12345', now),
    ).resolves.toBeNull();
    const invalid = Buffer.from(setup.secret);
    invalid[0] |= 0x80;
    await expect(totp.matchingStep(invalid, '123456', now)).resolves.toBeNull();
    setup.secret.fill(0);
  });
});

const openssl =
  process.env.STAFF_TEST_OPENSSL ??
  (process.platform === 'win32'
    ? 'C:/Program Files/Git/usr/bin/openssl.exe'
    : 'openssl');
let supportsOpenSsl: boolean;
try {
  execFileSync(openssl, ['version'], { stdio: 'ignore', windowsHide: true });
  supportsOpenSsl = true;
} catch {
  supportsOpenSsl = false;
}

describe.skipIf(!supportsOpenSsl)('actual Nodemailer over loopback', () => {
  let tlsOptions: tls.TlsOptions;
  let baselineCAs: string[];
  let certificate: string;
  const smtp: Omit<StaffSmtpSettings, 'port' | 'mode'> = {
    host: 'localhost',
    user: 'loopback',
    password: 'loopback-only',
    from: 'staff@example.test',
    portalOrigin: 'https://staff.example.test',
  };

  beforeAll(() => {
    baselineCAs = tls.getCACertificates('default');
    const dir = mkdtempSync(join(tmpdir(), 'min-ila-smtp-'));
    const key = join(dir, 'key.pem');
    const cert = join(dir, 'cert.pem');
    try {
      execFileSync(
        openssl,
        [
          'req',
          '-x509',
          '-nodes',
          '-newkey',
          'rsa:2048',
          '-keyout',
          key,
          '-out',
          cert,
          '-days',
          '1',
          '-subj',
          '/CN=localhost',
          '-addext',
          'subjectAltName=DNS:localhost',
        ],
        {
          stdio: 'ignore',
          windowsHide: true,
          timeout: 10_000,
        },
      );
      certificate = readFileSync(cert, 'utf8');
      tlsOptions = {
        key: readFileSync(key),
        cert: certificate,
        minVersion: 'TLSv1.2',
      };
    } finally {
      rmSync(key, { force: true });
      rmSync(cert, { force: true });
      rmdirSync(dir);
    }
  });

  afterAll(() => tls.setDefaultCACertificates(baselineCAs));

  async function fixture(
    mode: StaffSmtpSettings['mode'],
    options: { advertiseTls?: boolean; advertiseAuth?: boolean } = {},
  ) {
    const sockets = new Set<Socket>();
    const templates: string[] = [];
    let authenticated = 0;
    function track(socket: Socket) {
      sockets.add(socket);
      socket.on('error', () => undefined);
      socket.once('close', () => sockets.delete(socket));
    }
    function handle(socket: Socket, secure: boolean, greeting: boolean) {
      track(socket);
      let buffer = '';
      let body: string[] | undefined;
      let loggedIn = false;
      const reply = (response: string) => socket.write(response + '\r\n');
      if (greeting) reply('220 localhost local test only');
      const receive = (chunk: Buffer) => {
        buffer += chunk.toString('utf8');
        while (buffer.includes('\r\n')) {
          const end = buffer.indexOf('\r\n');
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (body) {
            if (line === '.') {
              templates.push(body.join('\n'));
              body = undefined;
              reply('250 2.0.0 accepted in fixture');
            } else body.push(line);
          } else if (line.startsWith('EHLO ')) {
            const capabilities = ['250-localhost'];
            if (secure && options.advertiseAuth !== false)
              capabilities.push('250-AUTH PLAIN');
            if (!secure && options.advertiseTls !== false)
              capabilities.push('250-STARTTLS');
            reply([...capabilities, '250 SIZE 65536'].join('\r\n'));
          } else if (
            line === 'STARTTLS' &&
            !secure &&
            options.advertiseTls !== false
          ) {
            reply('220 Ready for TLS');
            socket.off('data', receive);
            const upgraded = new tls.TLSSocket(socket, {
              ...tlsOptions,
              isServer: true,
            });
            handle(upgraded, true, false);
            return;
          } else if (
            line.startsWith('AUTH PLAIN ') &&
            secure &&
            options.advertiseAuth !== false
          ) {
            loggedIn =
              Buffer.from(line.slice(11), 'base64').toString() ===
              `\0${smtp.user}\0${smtp.password}`;
            if (loggedIn) authenticated++;
            reply(
              loggedIn
                ? '235 2.7.0 authenticated'
                : '535 Invalid synthetic fixture credential',
            );
          } else if (line === 'QUIT') {
            socket.end('221 Bye\r\n');
          } else if (!loggedIn) reply('530 Authentication required');
          else if (
            line.startsWith('MAIL FROM:<staff@example.test>') ||
            /^RCPT TO:<(invite|proof)@example\.test>$/.test(line)
          )
            reply('250 OK');
          else if (line === 'DATA') {
            body = [];
            reply('354 End data with dot');
          } else reply('550 Test fixture only accepts its own recipients');
        }
      };
      socket.on('data', receive);
    }
    const server =
      mode === 'IMPLICIT_TLS'
        ? tls.createServer(tlsOptions, (socket) => handle(socket, true, true))
        : createServer((socket) => handle(socket, false, true));
    server.on('connection', track);
    server.on('tlsClientError', () => undefined);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = (server.address() as { port: number }).port;
    return {
      settings: { ...smtp, port, mode },
      templates,
      authenticated: () => authenticated,
      close: async () => {
        for (const socket of sockets) socket.destroy();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      },
    };
  }

  it.each(['IMPLICIT_TLS', 'STARTTLS'] as const)(
    'requires trusted TLS and SMTP authentication in %s',
    async (mode) => {
      const server = await fixture(mode);
      try {
        const email = new StaffEmail(staffNodemailerTransport(server.settings));
        tls.setDefaultCACertificates(baselineCAs);
        await expect(
          email.verifyEmail('proof@example.test', '123456'),
        ).rejects.toThrow('Staff email was not confirmed');
        expect(server.templates).toEqual([]);
        tls.setDefaultCACertificates([...baselineCAs, certificate]);
        const refused = new StaffEmail(
          staffNodemailerTransport({ ...server.settings, password: 'wrong' }),
        );
        await expect(
          refused.verifyEmail('proof@example.test', '123456'),
        ).rejects.toThrow('Staff email was not confirmed');
        await expect(
          email.verifyEmail('proof@example.test', '123456'),
        ).resolves.toBe('ACCEPTED');
        await expect(
          email.invite('invite@example.test', 'loopback-token'),
        ).resolves.toBe('ACCEPTED');
        expect(server.authenticated()).toBe(2);
        expect(server.templates).toHaveLength(2);
        expect(server.templates[0]).toContain('verification code is 123456');
        expect(server.templates[1]).toMatch(
          /onboarding#invitation(?:=|=3D)loopback-token/,
        );
      } finally {
        await server.close();
      }
    },
  );

  it.each([{ advertiseTls: false }, { advertiseAuth: false }])(
    'refuses downgrade or unauthenticated delivery %j',
    async (options) => {
      tls.setDefaultCACertificates([...baselineCAs, certificate]);
      const server = await fixture('STARTTLS', options);
      try {
        const email = new StaffEmail(staffNodemailerTransport(server.settings));
        await expect(
          email.verifyEmail('proof@example.test', '123456'),
        ).rejects.toThrow('Staff email was not confirmed');
        expect(server.templates).toEqual([]);
        expect(server.authenticated()).toBe(0);
      } finally {
        await server.close();
      }
    },
  );

  it('fails closed when a loopback peer never sends its SMTP greeting', async () => {
    const sockets = new Set<Socket>();
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.once('close', () => sockets.delete(socket));
    });
    server.listen(0, '127.0.0.1');
    try {
      await once(server, 'listening');
      const { port } = server.address() as { port: number };
      const email = new StaffEmail(
        staffNodemailerTransport({ ...smtp, port, mode: 'STARTTLS' }),
      );
      await expect(
        email.verifyEmail('proof@example.test', '123456'),
      ).rejects.toThrow('Staff email was not confirmed');
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 10_000);
});
