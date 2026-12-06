import { HttpStatus, Injectable, Logger } from '@nestjs/common';

import { ConfigService } from '@nestjs/config';

import { z } from 'zod';

import { BusinessException } from '../common/exceptions/business.exception.js';

import type { SmsProvider, SmsSendResult } from './sms-provider.interface.js';

// ==========================================
// MsgPlus Response Schema
// ==========================================

const msgPlusSendResponseSchema = z.object({
  success: z.literal(true),
  sms_log_id: z.number().int().positive(),
  queued: z.literal(1),
});

@Injectable()
export class MsgPlusService implements SmsProvider {
  private readonly logger = new Logger(MsgPlusService.name);

  private readonly baseUrl: string;

  private readonly apiKey: string;

  private readonly senderName: string;

  private readonly templateId: number;

  constructor(private readonly configService: ConfigService) {
    this.baseUrl = this.configService.getOrThrow<string>('MSGPLUS_BASE_URL');

    this.apiKey = this.configService.getOrThrow<string>('MSGPLUS_API_KEY');

    this.senderName = this.configService.getOrThrow<string>(
      'MSGPLUS_SENDER_NAME',
    );

    this.templateId = this.configService.getOrThrow<number>(
      'MSGPLUS_TEMPLATE_ID',
    );
  }

  // ==========================================
  // Send OTP
  // ==========================================

  async sendOtp(phone: string, code: string): Promise<SmsSendResult> {
    this.validateInput(phone, code);

    const payload = {
      sender_name: this.senderName,

      template_id: this.templateId,

      numbers: [phone.slice(1)],

      vars: {
        P1: 'العميل',
        P2: 'Min-Ela',
        P3: code,
      },
    };

    let response: Response;

    try {
      response = await fetch(`${this.baseUrl}/send`, {
        method: 'POST',

        headers: {
          Authorization: `Bearer ${this.apiKey}`,

          'X-Timestamp': String(Math.floor(Date.now() / 1000)),

          'Content-Type': 'application/json',

          Accept: 'application/json',
        },

        body: JSON.stringify(payload),

        redirect: 'error',

        signal: AbortSignal.timeout(30000),
      });
    } catch {
      this.logger.error('MsgPlus connection failed or timed out');

      throw this.serviceUnavailable();
    }

    // ========================================
    // Validate HTTP Response
    // ========================================

    if (response.status !== 202) {
      this.logger.error(`MsgPlus request failed. Status: ${response.status}`);

      throw this.serviceUnavailable();
    }

    // ========================================
    // Validate Response Body
    // ========================================

    let responseBody: unknown;

    try {
      responseBody = await response.json();
    } catch {
      this.logger.error('Failed to read MsgPlus response');

      throw this.serviceUnavailable();
    }

    const parsed = msgPlusSendResponseSchema.safeParse(responseBody);

    if (!parsed.success) {
      this.logger.error('Invalid response received from MsgPlus');

      throw new BusinessException(
        'SMS_PROVIDER_INVALID_RESPONSE',
        'Invalid response received from SMS provider',
        HttpStatus.BAD_GATEWAY,
      );
    }

    this.logger.log('SMS accepted by provider for delivery');

    return {
      messageId: String(parsed.data.sms_log_id),
    };
  }

  // ==========================================
  // Input Validation
  // ==========================================

  private validateInput(phone: string, code: string): void {
    if (
      typeof phone !== 'string' ||
      !/^\+9639\d{8}$/.test(phone) ||
      phone.length !== 13
    ) {
      throw new BusinessException(
        'INVALID_PHONE_NUMBER',
        'Invalid Syrian mobile phone number',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (
      typeof code !== 'string' ||
      code.length !== 6 ||
      !/^\d{6}$/.test(code)
    ) {
      throw new BusinessException(
        'INVALID_OTP_CODE',
        'Invalid OTP code format',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  // ==========================================
  // Error Handling
  // ==========================================

  private serviceUnavailable(): BusinessException {
    return new BusinessException(
      'SMS_SERVICE_UNAVAILABLE',
      'SMS service is temporarily unavailable',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}
