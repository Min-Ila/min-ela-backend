import type { Request } from 'express';

import type { JwtIdentity } from './jwt-identity.interface.js';

export interface AuthRequest extends Request {
  identity?: JwtIdentity;
}
