/**
 * Portrait artwork for the founding roster.
 *
 * These 18 PNGs are real files in `public/avatars`, generated once and
 * committed; the set is explicit rather than guessed so a newly hired
 * employee falls back to the drawn figure instead of requesting a 404.
 */
const WITH_PORTRAIT = new Set([
  'chief-of-staff',
  'exec-assistant',
  'email-manager',
  'daily-planner',
  'academic-assistant',
  'business-manager',
  'strategy-analyst',
  'research-analyst',
  'creative-director',
  'software-engineer',
  'integration-manager',
  'lifestyle-assistant',
  'finance-organizer',
  'cost-manager',
  'automation-engineer',
  'innovation-manager',
  'security-officer',
  'qa-manager',
]);

/** Served path of an employee's portrait, or null when none was drawn. */
export function avatarUrl(employeeId: string): string | null {
  return WITH_PORTRAIT.has(employeeId) ? `/avatars/${employeeId}.png` : null;
}
