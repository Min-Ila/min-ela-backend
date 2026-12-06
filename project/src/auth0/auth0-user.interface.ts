export interface Auth0User {
  auth0Id: string;
  email: string | null;
  emailVerified: boolean;
  googleHostedDomain?: string;
  firstName: string | null;
  lastName: string | null;
  name: string | null;
  picture: string | null;
  blocked: boolean;
  identities?: readonly {
    provider: string;
    userId: string;
    connection: string;
  }[];
}

export function eligibleProviderIdentity(
  user: Auth0User | null,
  subject: string,
  connections: readonly string[],
  signedConnection: string | undefined,
) {
  const identity = user?.identities?.[0];
  if (
    !user ||
    user.auth0Id !== subject ||
    user.blocked !== false ||
    user.identities?.length !== 1 ||
    !identity ||
    !connections.includes(identity.connection) ||
    (signedConnection !== undefined &&
      signedConnection !== identity.connection) ||
    `${identity.provider}|${identity.userId}` !== subject
  ) {
    return null;
  }
  return identity;
}
