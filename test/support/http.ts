import { ConfigService } from '@nestjs/config';

export const httpTestConfig = {
  provide: ConfigService,
  useValue: new ConfigService({
    NODE_ENV: 'test',
    CORS_ALLOWED_ORIGINS: [],
    CORS_ALLOW_CREDENTIALS: false,
    TRUSTED_PROXY_ADDRESSES: [],
    HTTP_BODY_LIMIT_BYTES: 102_400,
    SWAGGER_ENABLED: false,
  }),
};
