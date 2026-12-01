export interface JwtIdentity {
  auth0Id: string;
  clientId: string;
  issuedAt: number;
  expiresAt: number;
}
