export interface SmsSendResult {
  messageId: string;
}

export interface SmsProvider {
  sendOtp(phone: string, code: string): Promise<SmsSendResult>;
}
