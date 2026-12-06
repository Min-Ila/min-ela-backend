import { describe, expect, it } from 'vitest';

import { normalizePhoneNumber } from '../../../project/src/common/utils/phone-number.js';

describe('normalizePhoneNumber', () => {
  const expected = '+963944123456';

  it.each([
    '0944123456',
    '963944123456',
    '00963944123456',
    '+963944123456',
    '0944 123 456',
    '0944-123-456',
    '٠٩٤٤١٢٣٤٥٦',
    '۰۹۴۴۱۲۳۴۵۶',
    '  0944123456  ',
  ])('should normalize Syrian phone number: %s', (phone) => {
    expect(normalizePhoneNumber(phone)).toBe(expected);
  });

  it.each([
    '',
    ' ',
    '0944123',
    '09441234567',
    '+201012345678',
    '+963114123456',
    'abc123',
    '0944abc123456',
    '++963944123456',
    '+963944123456 ext 123',
  ])('should reject invalid phone number: %s', (phone) => {
    expect(() => normalizePhoneNumber(phone)).toThrow(
      'Invalid Syrian mobile phone number',
    );
  });

  it('should be idempotent', () => {
    const normalized = normalizePhoneNumber('0944123456');

    expect(normalizePhoneNumber(normalized)).toBe(normalized);
  });
});
