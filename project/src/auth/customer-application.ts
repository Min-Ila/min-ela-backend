import type { ConfigService } from '@nestjs/config';

import type { Environment } from '../config/env.validation.js';
import type { JwtIdentity } from './jwt-identity.interface.js';

export function eligibleCustomerConnections(
  config: ConfigService<Environment, true>,
  { clientId, connection }: JwtIdentity,
): readonly string[] | undefined {
  const clients = config.getOrThrow('AUTH0_CUSTOMER_CLIENT_IDS', {
    infer: true,
  });
  if (!clients.includes(clientId)) return;

  const byClient = config.getOrThrow('AUTH0_CUSTOMER_CLIENT_CONNECTIONS', {
    infer: true,
  });
  const connections = Object.hasOwn(byClient, clientId)
    ? byClient[clientId]
    : config.getOrThrow('AUTH0_CUSTOMER_CONNECTIONS', { infer: true });

  if (connection !== undefined) {
    return connections.includes(connection) ? connections : undefined;
  }
  if (
    config.getOrThrow('NODE_ENV', { infer: true }) !== 'production' &&
    !config.get('AUTH0_ACCESS_CLAIM_NAMESPACE', { infer: true })
  ) {
    return connections;
  }
}
