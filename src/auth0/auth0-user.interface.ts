export interface Auth0User {
  auth0Id: string;
  email: string | null;
  emailVerified: boolean;
  firstName: string | null;
  lastName: string | null;
  name: string | null;
  picture: string | null;
  blocked: boolean;
}
