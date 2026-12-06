import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { MsgPlusService } from './msgplus.service.js';
import { SMS_PROVIDER } from './sms.constants.js';

@Module({
  imports: [ConfigModule],

  providers: [
    MsgPlusService,
    {
      provide: SMS_PROVIDER,
      useExisting: MsgPlusService,
    },
  ],

  exports: [SMS_PROVIDER],
})
export class SmsModule {}
