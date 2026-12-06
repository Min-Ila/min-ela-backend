import {
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { RedisService } from '../redis/redis.service.js';
import {
  assertStaffCsrf,
  assertStaffHost,
  assertStaffOrigin,
  inspectStaffCookies,
  parseStaffCredential,
  setStaffCeremonyHeaders,
  staffCookieOptions,
  staffCsrf,
  staffFlowCookie,
} from './staff-browser.js';

export const STAFF_BROWSER_SETTINGS = Symbol('STAFF_BROWSER_SETTINGS');
export interface StaffBrowserSettings {
  portalOrigin: string;
  csrfKey: Buffer;
}

const browserLifetimeMs = 15 * 60_000;
const millis = z.int().positive();
const opaque = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const generation = z.string().regex(/^[1-9]\d{0,18}$/);
const provider = z.strictObject({
  subject: z.string().min(1).max(255),
  clientId: z.string().min(1).max(255),
  connection: z.string().min(1).max(255),
  authenticatedAt: millis,
});
export const staffFlowState = z.strictObject({
  id: z.uuid(),
  digest: opaque,
  expiresAt: millis,
  invitation: z.strictObject({ id: z.uuid(), generation }).optional(),
  passwordReady: z.boolean().optional(),
  login: z
    .strictObject({
      id: z.uuid(),
      state: opaque,
      nonce: opaque,
      codeVerifier: opaque,
      startedAt: millis,
      clientId: z.string().max(255),
      connection: z.string().max(255),
      callbackUri: z.string().max(2048),
      destination: z.enum(['HOME', 'ONBOARDING']),
      expectedSubject: z.string().max(255).optional(),
    })
    .optional(),
  proven: provider
    .extend({
      attemptId: z.uuid(),
      startedAt: millis,
      account: z
        .strictObject({
          userId: z.uuid(),
          securityGeneration: generation,
          factorGeneration: generation,
          recoveryMarkerId: z.uuid().optional(),
        })
        .optional(),
    })
    .optional(),
  challenge: z
    .strictObject({
      id: z.uuid(),
      expiresAt: millis,
      failures: z.int().min(0).max(5),
      purpose: z.enum(['ADMISSION', 'ENROLLMENT', 'RECOVERY_ENROLLMENT']),
      keyVersion: z.int().min(1).max(32767).optional(),
      envelope: z
        .string()
        .regex(/^[A-Za-z0-9_-]{38,208}$/)
        .optional(),
      factorId: z.uuid().optional(),
      factorGeneration: generation.optional(),
    })
    .optional(),
});

export type StaffFlowState = z.infer<typeof staffFlowState>;
export interface BoundStaffFlow {
  credential: string;
  serialized: string;
  state: StaffFlowState;
}

export class InvalidStaffFlow extends UnauthorizedException {
  constructor(message = 'Staff flow is unavailable') {
    super(message);
  }
}

const compareAndSet = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
if ARGV[2] == '' then return redis.call('DEL', KEYS[1]) end
redis.call('SET', KEYS[1], ARGV[2], 'KEEPTTL')
return 1`;

function browserDigest(credential: string) {
  return createHash('sha256')
    .update('min-ila.staff-flow.v1\0')
    .update(credential)
    .digest('base64url');
}

@Injectable()
export class StaffBrowserFlows {
  constructor(
    private readonly redis: RedisService,
    @Optional()
    @Inject(STAFF_BROWSER_SETTINGS)
    private readonly settings?: StaffBrowserSettings,
  ) {}

  policy() {
    const policy = this.settings;
    if (
      !policy ||
      typeof policy.portalOrigin !== 'string' ||
      !policy.portalOrigin.startsWith('https://') ||
      !URL.canParse(policy.portalOrigin) ||
      new URL(policy.portalOrigin).origin !== policy.portalOrigin ||
      policy.csrfKey.length !== 32
    )
      throw new ServiceUnavailableException(
        'Staff authentication is unavailable',
      );
    return policy;
  }

  async browser(
    request: Request,
    response: Response,
    mode: 'context' | 'unsafe' | 'callback',
  ) {
    setStaffCeremonyHeaders(response);
    const { portalOrigin, csrfKey } = this.policy();
    assertStaffHost(request, portalOrigin);
    if (mode !== 'callback')
      assertStaffOrigin(request, portalOrigin, mode === 'unsafe');
    const cookie = inspectStaffCookies(request);
    if (
      request.headers.authorization !== undefined ||
      (cookie && cookie.name !== staffFlowCookie)
    )
      throw new UnauthorizedException('Staff flow is unavailable');
    if (cookie) {
      if (mode === 'unsafe')
        assertStaffCsrf(request, csrfKey, staffFlowCookie, cookie.value);
      try {
        return await this.load(cookie.value);
      } catch (error) {
        if (mode !== 'context' || !(error instanceof InvalidStaffFlow))
          throw error;
        return this.restart(response);
      }
    }
    if (mode !== 'context')
      throw new UnauthorizedException('Staff flow is unavailable');
    const result = await this.create();
    this.sendCookie(response, result);
    return result;
  }

  async restart(response: Response, invalidated?: BoundStaffFlow) {
    if (invalidated) {
      const removed = await this.operation(() =>
        this.redis
          .getClient()
          .eval(
            compareAndSet,
            1,
            this.key(invalidated.state.id),
            invalidated.serialized,
            '',
          ),
      );
      if (removed !== 1)
        throw new UnauthorizedException('Staff flow has changed');
    }
    const flow = await this.create();
    response.clearCookie(staffFlowCookie, staffCookieOptions);
    this.sendCookie(response, flow);
    return flow;
  }

  csrf(flow: BoundStaffFlow) {
    return staffCsrf(this.policy().csrfKey, staffFlowCookie, flow.credential);
  }

  sendCookie(response: Response, flow: BoundStaffFlow) {
    response.cookie(staffFlowCookie, flow.credential, {
      ...staffCookieOptions,
      expires: new Date(flow.state.expiresAt),
    });
  }

  async change(
    flow: BoundStaffFlow,
    fields: Partial<Omit<StaffFlowState, 'id' | 'digest' | 'expiresAt'>>,
    rotate = false,
  ) {
    const credential = rotate
      ? this.credential(flow.state.id)
      : flow.credential;
    const state = staffFlowState.parse({
      ...flow.state,
      ...fields,
      digest: browserDigest(credential),
    });
    const serialized = JSON.stringify(state);
    const result = await this.operation(() =>
      this.redis
        .getClient()
        .eval(
          compareAndSet,
          1,
          this.key(state.id),
          flow.serialized,
          serialized,
        ),
    );
    if (result !== 1) throw new UnauthorizedException('Staff flow has changed');
    return { credential, state, serialized };
  }

  private async load(credential: string): Promise<BoundStaffFlow> {
    let id: string;
    try {
      ({ id } = parseStaffCredential(credential));
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error;
      throw new InvalidStaffFlow();
    }
    const serialized = await this.operation(() =>
      this.redis.getClient().get(this.key(id)),
    );
    if (serialized === null) throw new InvalidStaffFlow();
    let decoded: unknown;
    try {
      decoded = JSON.parse(serialized);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      throw new InvalidStaffFlow();
    }
    const parsed = staffFlowState.safeParse(decoded);
    if (!parsed.success) throw new InvalidStaffFlow();
    const state = parsed.data;
    if (
      state.id !== id ||
      state.expiresAt <= Date.now() ||
      !timingSafeEqual(
        Buffer.from(state.digest, 'ascii'),
        Buffer.from(browserDigest(credential), 'ascii'),
      )
    )
      throw new InvalidStaffFlow();
    return { credential, state, serialized };
  }

  private async create(): Promise<BoundStaffFlow> {
    const id = randomUUID();
    const credential = this.credential(id);
    const state = {
      id,
      digest: browserDigest(credential),
      expiresAt: Date.now() + browserLifetimeMs,
    };
    const serialized = JSON.stringify(state);
    const result = await this.operation(() =>
      this.redis
        .getClient()
        .set(this.key(id), serialized, 'PX', browserLifetimeMs, 'NX'),
    );
    if (result !== 'OK')
      throw new ServiceUnavailableException('Staff flow is unavailable');
    return { credential, state, serialized };
  }

  private credential(id: string) {
    return `${id}.${randomBytes(32).toString('base64url')}`;
  }

  private key(id: string) {
    return `min-ila:staff:flow:v1:${id}`;
  }

  private async operation<T>(run: () => Promise<T>) {
    try {
      return await run();
    } catch {
      throw new ServiceUnavailableException(
        'Staff flow is temporarily unavailable',
      );
    }
  }
}
