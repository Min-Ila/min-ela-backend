import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  ForbiddenException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { BusinessException } from '../common/exceptions/business.exception.js';

export const staffFlowCookie = '__Host-staff_flow';
export const staffSessionCookie = '__Host-staff_session';
type StaffCookie = typeof staffFlowCookie | typeof staffSessionCookie;

export const staffCookieOptions = {
  secure: true,
  httpOnly: true,
  sameSite: 'lax',
  path: '/',
} as const;

const secretPattern = /^[A-Za-z0-9_-]{43}$/;
export const validStaffSecret = (value: string) =>
  secretPattern.test(value) &&
  Buffer.from(value, 'base64url').toString('base64url') === value;

export function parseStaffCredential(value: string) {
  const [id, secret, extra] = value.split('.');
  if (
    extra !== undefined ||
    !id ||
    !secret ||
    !z.uuid().safeParse(id).success ||
    !validStaffSecret(secret)
  )
    throw new UnauthorizedException('Authentication required');
  return { id, secret: Buffer.from(secret, 'base64url') };
}

export function inspectStaffCookies(request: Request) {
  const { cookie, authorization } = request.headers;
  const staffFields = (cookie ?? '')
    .split(/[;,]/)
    .map((field) => field.trim())
    .filter((field) => /^__Host-staff_(flow|session)(?:[=\s]|$)/.test(field));
  if (staffFields.length === 0) return undefined;
  const [name, value] = staffFields[0].split('=');
  if (
    staffFields.length !== 1 ||
    authorization !== undefined ||
    request.headersDistinct?.authorization?.length ||
    cookie?.includes(',') ||
    (name !== staffFlowCookie && name !== staffSessionCookie) ||
    !value ||
    staffFields[0] !== `${name}=${value}`
  )
    throw new BusinessException(
      'INVALID_AUTHORIZATION_HEADER',
      'Invalid authorization header',
      authorization === undefined
        ? HttpStatus.UNAUTHORIZED
        : HttpStatus.BAD_REQUEST,
    );
  return { name, value };
}

export function staffCsrf(
  key: Buffer,
  purpose: StaffCookie,
  credential: string,
) {
  if (key.length !== 32) throw new Error('Staff CSRF key is unavailable');
  return createHmac('sha256', key)
    .update(JSON.stringify(['min-ila.staff-csrf.v1', purpose, credential]))
    .digest('base64url');
}

export function assertStaffOrigin(
  request: Request,
  origin: string,
  unsafe: boolean,
) {
  const header = request.headers.origin;
  if (
    (request.headersDistinct?.origin?.length ?? 0) > 1 ||
    ((unsafe || header !== undefined) && header !== origin)
  )
    throw new ForbiddenException('Invalid request origin');
}

export function assertStaffHost(request: Request, origin: string) {
  // Express selects the authority and protocol using the configured proxy trust.
  // Reject ambiguous headers before using its first-value normalization.
  for (const name of [
    'host',
    'x-forwarded-host',
    'x-forwarded-proto',
  ] as const) {
    const value = request.headers[name];
    if (
      (request.headersDistinct?.[name]?.length ?? 0) > 1 ||
      (value !== undefined && (!value || value.includes(',')))
    )
      throw new ForbiddenException('Invalid Staff host');
  }
  if (
    request.protocol !== 'https' ||
    canonicalHttpsAuthority(request.host) !== new URL(origin).host
  )
    throw new ForbiddenException('Invalid Staff host');
}

function canonicalHttpsAuthority(authority: string | undefined) {
  const match =
    /^(\[[0-9a-f:.]+\]|[a-z0-9.-]{1,253})(?::([1-9][0-9]{0,4}))?$/i.exec(
      authority ?? '',
    );
  if (!match) return undefined;
  const [, hostname, port] = match;
  if (port && Number(port) > 65535) return undefined;
  if (
    !hostname.startsWith('[') &&
    hostname
      .split('.')
      .some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
  )
    return undefined;
  try {
    const url = new URL(`https://${authority}`);
    // Disallow URL parser aliases such as shorthand or octal IPv4.
    if (!hostname.startsWith('[') && url.hostname !== hostname.toLowerCase())
      return undefined;
    return url.host;
  } catch {
    return undefined;
  }
}

export function assertStaffCsrf(
  request: Request,
  key: Buffer,
  purpose: StaffCookie,
  credential: string,
) {
  const provided = request.headers['x-csrf-token'];
  if (
    typeof provided !== 'string' ||
    !validStaffSecret(provided) ||
    (request.headersDistinct?.['x-csrf-token']?.length ?? 0) > 1 ||
    !timingSafeEqual(
      Buffer.from(provided, 'ascii'),
      Buffer.from(staffCsrf(key, purpose, credential), 'ascii'),
    )
  )
    throw new BusinessException(
      'CSRF_REQUIRED',
      'Request protection is required',
      HttpStatus.FORBIDDEN,
    );
}

export function setStaffCeremonyHeaders(response: Response) {
  response.set('Cache-Control', 'no-store');
  response.set('Referrer-Policy', 'no-referrer');
}
