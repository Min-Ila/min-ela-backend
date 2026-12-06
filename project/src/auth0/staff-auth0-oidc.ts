import { UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';

const authTime = z.int().positive();
const passwordEvidence = z.strictObject({
  method: z.literal('pwd'),
  authenticatedAt: authTime,
  connection: z.string().min(1),
});

export const staffLoginLifetimeMs = 10 * 60_000;

export interface StaffOidcSettings {
  issuer: string;
  clientId: string;
  clientSecret: string;
  connection: string;
  callbackUri: string;
  claimNamespace: string;
  clockSkewSeconds: number;
}

export interface StaffOidcAttempt {
  state: string;
  nonce: string;
  codeVerifier: string;
  startedAt: number;
  clientId: string;
  connection: string;
  callbackUri: string;
  expectedSubject?: string;
}

function exactHttps(value: string) {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    url.href !== value
  )
    throw new Error('Invalid Staff OIDC URL');
  return url;
}

export class StaffAuth0Oidc {
  private readonly issuer: URL;

  constructor(
    private readonly settings: StaffOidcSettings,
    private readonly keys: JWTVerifyGetKey,
    private readonly exchangeRequest: typeof fetch = fetch,
  ) {
    this.issuer = exactHttps(settings.issuer);
    const callback = exactHttps(settings.callbackUri);
    const namespace = new URL(settings.claimNamespace);
    if (
      this.issuer.href !== this.issuer.origin + '/' ||
      callback.pathname !== '/v1/staff-auth/callback' ||
      !/^[\w-]{1,255}$/.test(settings.clientId) ||
      !/^[\w-]{1,255}$/.test(settings.connection) ||
      !settings.clientSecret ||
      namespace.protocol !== 'https:' ||
      namespace.username ||
      namespace.password ||
      namespace.hash ||
      namespace.search ||
      settings.claimNamespace.endsWith('/') ||
      !Number.isInteger(settings.clockSkewSeconds) ||
      settings.clockSkewSeconds < 0 ||
      settings.clockSkewSeconds > 5
    )
      throw new Error('Invalid Staff OIDC settings');
  }

  authorizationUrl(attempt: StaffOidcAttempt) {
    this.assertBinding(attempt);
    const url = new URL('/authorize', this.issuer);
    url.search = new URLSearchParams({
      response_type: 'code',
      response_mode: 'query',
      client_id: attempt.clientId,
      connection: attempt.connection,
      redirect_uri: attempt.callbackUri,
      scope: 'openid',
      prompt: 'login',
      max_age: '0',
      state: attempt.state,
      nonce: attempt.nonce,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256')
        .update(attempt.codeVerifier)
        .digest('base64url'),
    }).toString();
    return url.href;
  }

  async complete(attempt: StaffOidcAttempt, code: string) {
    this.assertBinding(attempt);
    try {
      if (!code || code.length > 4096) throw new Error('Invalid code');
      const response = await this.exchangeRequest(
        new URL('/oauth/token', this.issuer),
        {
          method: 'POST',
          redirect: 'error',
          cache: 'no-store',
          signal: AbortSignal.timeout(10_000),
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            client_id: attempt.clientId,
            client_secret: this.settings.clientSecret,
            code,
            code_verifier: attempt.codeVerifier,
            redirect_uri: attempt.callbackUri,
          }),
        },
      );
      if (!response.ok) throw new Error('Code exchange rejected');
      const body = z
        .object({ id_token: z.string().min(1).max(16_384) })
        .parse(await response.json());
      return await this.verifyIdToken(attempt, body.id_token, new Date());
    } catch {
      throw new UnauthorizedException('Staff sign-in could not be verified');
    }
  }

  async verifyIdToken(attempt: StaffOidcAttempt, token: string, now: Date) {
    this.assertBinding(attempt);
    const { issuer, clockSkewSeconds, claimNamespace } = this.settings;
    const { payload } = await jwtVerify(token, this.keys, {
      algorithms: ['RS256'],
      issuer,
      audience: attempt.clientId,
      requiredClaims: ['sub', 'iat', 'exp', 'auth_time', 'nonce'],
      currentDate: now,
      clockTolerance: clockSkewSeconds,
      maxTokenAge: '10m',
    });
    const evidence = passwordEvidence.safeParse(
      payload[`${claimNamespace}/recent-authentication`],
    );
    const seconds = Math.floor(now.getTime() / 1000);
    const authenticatedAt = authTime.safeParse(payload.auth_time);
    const issuedAt = authTime.safeParse(payload.iat);
    if (
      !payload.sub ||
      // oxlint-disable-next-line eslint/no-control-regex -- Staff subjects reject whitespace, controls, and extra separators.
      !/^auth0\|[^\s\x00-\x1f\x7f|]{1,249}$/.test(payload.sub) ||
      (attempt.expectedSubject !== undefined &&
        payload.sub !== attempt.expectedSubject) ||
      !(
        payload.aud === attempt.clientId ||
        (Array.isArray(payload.aud) &&
          payload.aud.length === 1 &&
          payload.aud[0] === attempt.clientId)
      ) ||
      (payload.azp !== undefined && payload.azp !== attempt.clientId) ||
      payload.nonce !== attempt.nonce ||
      payload[`${claimNamespace}/connection`] !== attempt.connection ||
      !evidence.success ||
      evidence.data.connection !== attempt.connection ||
      !authenticatedAt.success ||
      !issuedAt.success ||
      evidence.data.authenticatedAt !== authenticatedAt.data ||
      attempt.startedAt > now.getTime() ||
      now.getTime() >= attempt.startedAt + staffLoginLifetimeMs ||
      authenticatedAt.data <
        Math.floor(attempt.startedAt / 1000) - clockSkewSeconds ||
      authenticatedAt.data > seconds + clockSkewSeconds ||
      issuedAt.data < authenticatedAt.data
    )
      throw new UnauthorizedException('Staff sign-in could not be verified');
    return {
      subject: payload.sub,
      clientId: attempt.clientId,
      connection: attempt.connection,
      authenticatedAt: authenticatedAt.data,
    };
  }

  private assertBinding(attempt: StaffOidcAttempt) {
    if (
      attempt.clientId !== this.settings.clientId ||
      attempt.connection !== this.settings.connection ||
      attempt.callbackUri !== this.settings.callbackUri ||
      ![attempt.codeVerifier, attempt.state, attempt.nonce].every((value) =>
        /^[A-Za-z0-9_-]{43}$/.test(value),
      ) ||
      !Number.isSafeInteger(attempt.startedAt) ||
      attempt.startedAt <= 0
    )
      throw new UnauthorizedException('Staff sign-in could not be verified');
  }
}
