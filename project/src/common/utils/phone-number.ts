import { HttpStatus } from '@nestjs/common';

import { BusinessException } from '../exceptions/business.exception.js';

export function normalizePhoneNumber(phone: string): string {
  if (typeof phone !== 'string' || phone.length > 40) {
    throw invalidPhoneNumber();
  }

  let normalized = phone
    .trim()

    // Arabic digits
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))

    // Persian digits
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))

    // Remove formatting separators
    .replace(/[ \t-]/g, '');

  // International format with 00
  if (normalized.startsWith('00963')) {
    normalized = `+${normalized.slice(2)}`;
  }

  // Syrian local format
  else if (normalized.startsWith('09')) {
    normalized = `+963${normalized.slice(1)}`;
  }

  // International format without +
  else if (normalized.startsWith('963')) {
    normalized = `+${normalized}`;
  }

  // Validate canonical Syrian mobile format
  if (normalized.length !== 13 || !/^\+9639[0-9]{8}$/.test(normalized)) {
    throw invalidPhoneNumber();
  }

  return normalized;
}

function invalidPhoneNumber(): BusinessException {
  return new BusinessException(
    'INVALID_PHONE_NUMBER',
    'Invalid Syrian mobile phone number',
    HttpStatus.BAD_REQUEST,
  );
}
