export interface JwtIdentity {
  auth0Id: string;
  clientId: string;
  issuedAt: number;
  expiresAt: number;
  tokenBinding: string;
  connection?: string;
  recentAuthentication?: {
    authenticatedAt: number;
    connection: string;
    tokenBinding: string;
  };
}
