import {
  createParamDecorator,
  ForbiddenException,
  type ExecutionContext,
} from '@nestjs/common';

import type { AuthRequest } from './auth-request.interface.js';

export const CurrentAccess = createParamDecorator(
  (_data: unknown, context: ExecutionContext) => {
    const access = context.switchToHttp().getRequest<AuthRequest>().access;
    if (!access) throw new ForbiddenException();
    return access;
  },
);

export const CurrentAccount = createParamDecorator(
  (_data: unknown, context: ExecutionContext) => {
    const request = context.switchToHttp().getRequest<AuthRequest>();
    const user = request.account;
    if (!user || user.id !== request.access?.userId)
      throw new ForbiddenException();
    return user;
  },
);
