// Configuration is read from the environment only. Nothing secret is ever written
// to the database, the audit log or the client bundle.
function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined || value === '') {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const env = {
  databaseUrl: required('DATABASE_URL', 'postgres://reos:reos_dev_password@127.0.0.1:5432/reos'),
  sessionSecret: required('SESSION_SECRET', 'dev-only-insecure-session-secret-change-me'),
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS ?? 12),
  baseUrl: process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000',
  defaultCurrency: process.env.DEFAULT_CURRENCY ?? 'QAR',
  defaultTimezone: process.env.DEFAULT_TIMEZONE ?? 'Asia/Qatar',
  // Set only when the owner has explicitly enabled an AI provider.
  anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? '',
  isProduction: process.env.NODE_ENV === 'production',
};

export function assertProductionSafety(): string[] {
  const problems: string[] = [];
  if (!env.isProduction) return problems;
  if (env.sessionSecret.startsWith('dev-only')) problems.push('SESSION_SECRET is still the development default');
  if (env.databaseUrl.includes('reos_dev_password')) problems.push('DATABASE_URL still uses the development password');
  if (!env.baseUrl.startsWith('https://')) problems.push('PUBLIC_BASE_URL must be https in production');
  return problems;
}
