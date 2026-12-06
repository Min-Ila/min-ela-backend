import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { MsgPlusService } from '../../../project/src/sms/msgplus.service.js';

describe('MsgPlusService', () => {
  let service: MsgPlusService;

  const fetchMock = vi.fn<typeof fetch>();

  const phone = '+963900000000';
  const code = '482916';

  const config = {
    MSGPLUS_BASE_URL: 'https://sms.msgplus.tech/api/v1',

    MSGPLUS_API_KEY: 'test-api-key',

    MSGPLUS_SENDER_NAME: 'Msgplus',

    MSGPLUS_TEMPLATE_ID: 3,
  };

  beforeEach(() => {
    fetchMock.mockReset();

    vi.stubGlobal('fetch', fetchMock);

    service = new MsgPlusService(new ConfigService(config));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // ==========================================
  // Response Helper
  // ==========================================

  function createResponse(body: unknown, status = 202): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: {
        'Content-Type': 'application/json',
      },
    });
  }

  // ==========================================
  // Successful SMS Request
  // ==========================================

  it('should send OTP and return the message ID', async () => {
    const logSpy = vi.spyOn(Logger.prototype, 'log');

    fetchMock.mockResolvedValue(
      createResponse({
        success: true,
        sms_log_id: 52349,
        queued: 1,
        encoding: 'unicode',
        sms_parts: 1,
        cost: 1,

        template: {
          resolved: `Verification code: ${code}`,
        },
      }),
    );

    const result = await service.sendOtp(phone, code);

    expect(result).toEqual({
      messageId: '52349',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);

    expect(fetchMock).toHaveBeenCalledWith(
      'https://sms.msgplus.tech/api/v1/send',

      expect.objectContaining({
        method: 'POST',

        redirect: 'error',

        headers: {
          Authorization: 'Bearer test-api-key',

          'X-Timestamp': expect.stringMatching(/^\d+$/),

          'Content-Type': 'application/json',

          Accept: 'application/json',
        },
      }),
    );

    const body = fetchMock.mock.calls[0]?.[1]?.body;
    if (typeof body !== 'string') throw new Error('Expected a JSON body');

    expect(JSON.parse(body)).toEqual({
      sender_name: 'Msgplus',

      template_id: 3,

      numbers: [phone.slice(1)],

      vars: {
        P1: 'العميل',
        P2: 'Min-Ela',
        P3: code,
      },
    });

    // Sensitive data must not be logged

    const logs = JSON.stringify(logSpy.mock.calls);

    expect(logs).not.toContain(code);
    expect(logs).not.toContain(phone);
    expect(logs).not.toContain(config.MSGPLUS_API_KEY);
  });

  // ==========================================
  // Phone Number Validation
  // ==========================================

  it.each(['', '0900000000', '+201000000000', '+96390000000'])(
    'should reject invalid phone number: %s',
    async (invalidPhone) => {
      await expect(service.sendOtp(invalidPhone, code)).rejects.toMatchObject({
        status: 400,
      });

      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  // ==========================================
  // OTP Format Validation
  // ==========================================

  it.each(['', '12345', '1234567', 'ABC123'])(
    'should reject invalid OTP format: %s',
    async (invalidCode) => {
      await expect(service.sendOtp(phone, invalidCode)).rejects.toMatchObject({
        status: 400,
      });

      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  // ==========================================
  // Provider HTTP Errors
  // ==========================================

  it.each([401, 403, 422, 429, 500, 503])(
    'should handle provider HTTP error: %s',
    async (status) => {
      fetchMock.mockResolvedValue(
        createResponse(
          {
            success: false,
            message: 'Provider request failed',
          },
          status,
        ),
      );

      await expect(service.sendOtp(phone, code)).rejects.toMatchObject({
        status: 503,
      });

      // No automatic retry

      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  // ==========================================
  // Network Failure
  // ==========================================

  it('should handle network failures without retrying', async () => {
    fetchMock.mockRejectedValue(new Error('Network connection failed'));

    await expect(service.sendOtp(phone, code)).rejects.toMatchObject({
      status: 503,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // ==========================================
  // Invalid JSON
  // ==========================================

  it('should reject invalid JSON responses', async () => {
    fetchMock.mockResolvedValue(
      new Response('invalid-json', {
        status: 202,
      }),
    );

    await expect(service.sendOtp(phone, code)).rejects.toMatchObject({
      status: 503,
    });
  });

  // ==========================================
  // Invalid Response Schema
  // ==========================================

  it.each([
    {
      success: false,
      sms_log_id: 52349,
      queued: 1,
    },
    {
      success: true,
      queued: 1,
    },
    {
      success: true,
      sms_log_id: 52349,
      queued: 0,
    },
  ])('should reject invalid provider responses', async (body) => {
    fetchMock.mockResolvedValue(createResponse(body));

    await expect(service.sendOtp(phone, code)).rejects.toMatchObject({
      status: 502,
    });
  });

  // ==========================================
  // Sensitive Data Protection
  // ==========================================

  it('should not log sensitive provider errors', async () => {
    const errorSpy = vi.spyOn(Logger.prototype, 'error');

    fetchMock.mockRejectedValue(
      new Error(`${phone} ${code} ${config.MSGPLUS_API_KEY}`),
    );

    await expect(service.sendOtp(phone, code)).rejects.toMatchObject({
      status: 503,
    });

    const logs = JSON.stringify(errorSpy.mock.calls);

    expect(errorSpy).toHaveBeenCalled();

    expect(logs).not.toContain(phone);
    expect(logs).not.toContain(code);
    expect(logs).not.toContain(config.MSGPLUS_API_KEY);
  });
});
