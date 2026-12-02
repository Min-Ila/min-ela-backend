import { z } from "zod";

const portSchema = z.coerce.number().int().min(1).max(65535);

// Database environment: required by TypeORM CLI.
const databaseEnvSchema = z.object({
  DB_HOST: z.string().trim().min(1),
  DB_PORT: portSchema,
  DB_USERNAME: z.string().trim().min(1),
  DB_PASSWORD: z.string().min(1),
  DB_DATABASE: z.string().trim().min(1),
});

// Full application environment.
const envSchema = databaseEnvSchema.extend({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),

  PORT: portSchema.default(3000),

  // OSRM Configuration
  OSRM_BASE_URL: z
    .string()
    .trim()
    .url()
    .refine((value) => {
      try {
        const url = new URL(value);

        return (
          ["http:", "https:"].includes(url.protocol) &&
          !url.username &&
          !url.password &&
          !url.search &&
          !url.hash
        );
      } catch {
        return false;
      }
    })
    .default("http://127.0.0.1:5000"),

  // Auth0 Configuration
  AUTH0_DOMAIN: z
    .string()
    .min(1)
    .regex(
      /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/,
      "AUTH0_DOMAIN must be a valid hostname",
    ),

  AUTH0_AUDIENCE: z.string().url(),

  AUTH0_MANAGEMENT_CLIENT_ID: z.string().min(1),

  AUTH0_MANAGEMENT_CLIENT_SECRET: z.string().min(1),

  AUTH0_MANAGEMENT_AUDIENCE: z.string().url(),

  AUTH0_ALLOWED_CLIENT_IDS: z.string().trim().min(1),

  CLOUDINARY_CLOUD_NAME: z.string().trim().optional(),
  CLOUDINARY_API_KEY: z.string().trim().optional(),
  CLOUDINARY_API_SECRET: z.string().trim().optional(),
});

export type DatabaseEnvironment = z.infer<typeof databaseEnvSchema>;
export type Environment = z.infer<typeof envSchema>;

export function validateDatabaseEnv(
  config: Record<string, unknown>,
): DatabaseEnvironment {
  const result = databaseEnvSchema.safeParse(config);

  if (!result.success) {
    const fields = [
      ...new Set(result.error.issues.map((issue) => issue.path.join("."))),
    ];

    throw new Error(
      `Missing or invalid database environment variables: ${fields.join(", ")}`,
    );
  }

  return result.data;
}

export function validateEnv(config: Record<string, unknown>): Environment {
  const result = envSchema.safeParse(config);

  if (!result.success) {
    const fields = [
      ...new Set(result.error.issues.map((issue) => issue.path.join("."))),
    ];

    throw new Error(
      `Missing or invalid environment variables: ${fields.join(", ")}`,
    );
  }

  return result.data;
}
