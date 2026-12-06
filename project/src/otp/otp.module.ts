import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { RedisModule } from '../redis/redis.module.js';
import { SmsModule } from '../sms/sms.module.js';
import { OtpService } from './otp.service.js';

@Module({
  imports: [ConfigModule, RedisModule, SmsModule],
  providers: [OtpService],
  exports: [OtpService],
})
export class OtpModule {}
