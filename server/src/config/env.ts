import { z } from 'zod';

const csv = (fallback: string[] = []) =>
  z
    .string()
    .optional()
    .transform((v) =>
      v
        ? v
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : fallback,
    );

/**
 * Secrets are required rather than defaulted. A silent fallback secret is the
 * kind of thing that ships to production and forges every token in the system,
 * so the process refuses to boot without one. Local and compose runs supply
 * these explicitly through the environment.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(['silent', 'fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),

  // Tunable because the right ceiling differs by environment. An end to end
  // suite signs up dozens of accounts from one address and would otherwise
  // trip the credential limiter, and a deployment behind a shared egress IP
  // has the same problem with real users.
  RATE_LIMIT_GLOBAL_MAX: z.coerce.number().int().positive().default(300),
  RATE_LIMIT_AUTH_MAX: z.coerce.number().int().positive().default(10),
  RATE_LIMIT_AUTH_WINDOW_MINUTES: z.coerce.number().int().positive().default(15),
  RATE_LIMIT_CHAT_MAX: z.coerce.number().int().positive().default(20),

  BCRYPT_ROUNDS: z.coerce.number().int().min(10).max(15).default(12),
  MAX_FAILED_LOGINS: z.coerce.number().int().positive().default(5),
  ACCOUNT_LOCK_MINUTES: z.coerce.number().int().positive().default(15),

  CORS_ORIGINS: csv(['http://localhost:5173']),
  COOKIE_DOMAIN: z.string().optional(),
  TRUST_PROXY: z.coerce.boolean().default(false),

  OPENROUTER_API_KEY: z.string().optional(),
  OPENROUTER_MODELS: csv([
    'google/gemma-4-31b-it:free',
    'nvidia/nemotron-3.5-lightning:free',
    'baidu/ernie-5.5-flash-preview:free',
  ]),
  OPENROUTER_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  PUBLIC_APP_URL: z.string().default('http://localhost:5173'),
  APP_NAME: z.string().default('AI Support Agent'),

  AI_DAILY_MESSAGE_LIMIT: z.coerce.number().int().positive().default(40),
  AI_CACHE_TTL_HOURS: z.coerce.number().int().positive().default(24),

  RAG_TOP_K: z.coerce.number().int().min(1).max(10).default(4),
  RAG_MIN_SCORE: z.coerce.number().min(0).max(1).default(0.12),
  EMBEDDING_MODEL: z.string().default('Xenova/all-MiniLM-L6-v2'),
  EMBEDDING_CACHE_DIR: z.string().default('.models'),
  // Set when the API process should also serve the built client, which is how
  // a single-service host runs the whole app behind one origin.
  CLIENT_DIST_PATH: z.string().optional(),
  // Turned off in tests so the suite neither downloads weights nor depends on
  // a network. Retrieval then runs on the lexical index alone.
  EMBEDDINGS_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
});

export type Env = z.infer<typeof envSchema>;

function load(): Env {
  const parsed = envSchema.safeParse(process.env);

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    // Predates the logger, which itself depends on validated config.
    console.error(`Invalid environment configuration:\n${issues}`);
    process.exit(1);
  }

  return parsed.data;
}

export const env = load();

export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';

/** True when a real upstream model is reachable; otherwise the mock provider runs. */
export const hasUpstreamModel = Boolean(env.OPENROUTER_API_KEY);
