/**
 * Node-only startup check, loaded from instrumentation.ts. In production it refuses to
 * start with development secrets, a development database password or a non-HTTPS public URL.
 * ALLOW_INSECURE_LOCAL_PRODUCTION=yes exists only for local benchmarks of a production
 * build (see docs/TESTING.md); it logs loudly and must never be set on a real deployment.
 */
import { assertProductionSafety } from './env';

export function runStartupCheck(): void {
  const problems = assertProductionSafety();
  if (problems.length === 0) return;
  if (process.env.ALLOW_INSECURE_LOCAL_PRODUCTION === 'yes') {
    console.warn(`[reos] INSECURE LOCAL PRODUCTION BUILD — not for deployment:\n  - ${problems.join('\n  - ')}`);
    return;
  }
  console.error(`[reos] Refusing to start:\n  - ${problems.join('\n  - ')}`);
  process.exit(1);
}
