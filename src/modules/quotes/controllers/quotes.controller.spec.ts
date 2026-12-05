import { PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import type { Response } from 'express';

import {
  AccessPolicy,
  AuthenticationIntent,
} from '../../../auth/access-policy.js';
import type { JwtIdentity } from '../../../auth/jwt-identity.interface.js';
import { PermissionRegistry as P } from '../../../permissions/permission-registry.js';
import { PermissionScope } from '../../../roles/permission-scope.enum.js';
import { QuoteHistoryQueryDto } from '../dto/quote-history-query.dto.js';
import { QuoteRejectDto } from '../dto/quote-reject.dto.js';
import { QuoteRequestDto } from '../dto/quote-request.dto.js';
import { QuotesService } from '../services/quotes.service.js';
import { QuotesController } from './quotes.controller.js';

const ORDER = '00000000-0000-4000-8000-000000000002';
const QUOTE = '00000000-0000-4000-8000-000000000003';
const REQUEST = '00000000-0000-4000-8000-000000000099';
const identity: JwtIdentity = {
  auth0Id: 'auth0|customer',
  clientId: 'client',
  issuedAt: 1,
  expiresAt: 2,
  tokenBinding: 'a'.repeat(64),
};

describe('QuotesController', () => {
  const service = {
    issue: vi.fn(),
    list: vi.fn(),
    get: vi.fn(),
    reject: vi.fn(),
  };
  const controller = new QuotesController(service as unknown as QuotesService);
  const response = {
    getHeader: vi.fn().mockReturnValue(REQUEST),
  } as unknown as Response;

  it('passes CUS-016 expectedVersion, idempotency key and server request ID', async () => {
    const input: QuoteRequestDto = { expectedVersion: 5 };
    const result = { id: QUOTE };
    service.issue.mockResolvedValue(result);

    await expect(
      controller.issue(identity, ORDER, input, 'quote-request-key', response),
    ).resolves.toBe(result);

    expect(service.issue).toHaveBeenCalledWith({
      identity,
      orderId: ORDER,
      expectedVersion: 5,
      idempotencyKey: 'quote-request-key',
      requestId: REQUEST,
    });
  });

  it('passes CUS-017 pagination without adding ownership input', async () => {
    const query: QuoteHistoryQueryDto = { page: 2, limit: 10 };
    const result = [{ id: QUOTE }];
    service.list.mockResolvedValue(result);

    await expect(controller.list(identity, ORDER, query)).resolves.toBe(result);
    expect(service.list).toHaveBeenCalledWith(identity, ORDER, query);
  });

  it('passes both order and quote IDs for CUS-018', async () => {
    const result = { id: QUOTE };
    service.get.mockResolvedValue(result);

    await expect(controller.get(identity, ORDER, QUOTE)).resolves.toBe(result);
    expect(service.get).toHaveBeenCalledWith(identity, ORDER, QUOTE);
  });

  it('passes CUS-020 expectedVersion, optional reason and server request ID', async () => {
    const input: QuoteRejectDto = {
      expectedVersion: 6,
      reason: 'Please revise the amount.',
    };
    const result = { id: QUOTE };
    service.reject.mockResolvedValue(result);

    await expect(
      controller.reject(identity, ORDER, QUOTE, input, response),
    ).resolves.toBe(result);
    expect(service.reject).toHaveBeenCalledWith(
      identity,
      ORDER,
      QUOTE,
      input,
      REQUEST,
    );
  });

  it('mounts under the approved versioned customer quote path', () => {
    expect(Reflect.getMetadata(PATH_METADATA, QuotesController)).toBe(
      'orders/:orderId/quotes',
    );
  });

  it('requires the exact customer OWN permission for each route', () => {
    const reflector = new Reflector();
    const routes = [
      ['issue', P.QUOTES_REQUEST.code],
      ['list', P.QUOTES_READ.code],
      ['get', P.QUOTES_READ.code],
      ['reject', P.QUOTES_REJECT.code],
    ] as const;

    for (const [method, code] of routes) {
      expect(
        reflector.get(AccessPolicy, QuotesController.prototype[method]),
      ).toEqual({
        kind: 'permission',
        intent: AuthenticationIntent.CUSTOMER_PROTECTED,
        code,
        scopes: [PermissionScope.OWN],
      });
    }
  });
});
