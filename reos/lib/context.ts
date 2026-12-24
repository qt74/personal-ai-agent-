/** Per-request context for server components: session, permissions, locale, organisation flags. */
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { currentSession } from './auth';
import { buildAccessProfile, can, GRANTS_SQL, type AccessProfile } from './rbac';
import { orgQuery } from './db';
import { dictionaries, type Locale } from './i18n';

export const getLocale = cache(async (): Promise<Locale> => {
  const jar = await cookies();
  return jar.get('reos_locale')?.value === 'ar' ? 'ar' : 'en';
});

export const getAppContext = cache(async () => {
  const session = await currentSession();
  if (!session) redirect('/login');
  if (!session.mfaSatisfied) redirect('/login/mfa');
  // One round trip, one transaction: grants, organisation and user for this request.
  const [row] = await orgQuery<{
    grants: Array<{ role_code: string; legal_entity_id: string | null; permission_code: string }> | null;
    org: { name: string; is_synthetic: boolean; base_currency: string };
    usr: { full_name: string; email: string };
  }>(session.organisationId, `
    select (select json_agg(g) from (${GRANTS_SQL}) g) grants,
           (select json_build_object('name', name, 'is_synthetic', is_synthetic, 'base_currency', base_currency)
              from organisation where id = $2) org,
           (select json_build_object('full_name', full_name, 'email', email) from app_user where id = $1) usr`,
    [session.userId, session.organisationId]);
  const profile = buildAccessProfile(session, row?.grants ?? []);
  const locale = await getLocale();
  const org = row.org;
  const user = row.usr;
  return {
    session, profile, locale, t: dictionaries[locale], org, user,
    can: (permission: string, entityId?: string | null) => can(profile, permission, entityId),
  };
});

export type AppContext = Awaited<ReturnType<typeof getAppContext>>;

export function requirePage(ctx: AppContext, permission: string): void {
  if (!ctx.can(permission)) redirect('/dashboard?denied=' + encodeURIComponent(permission));
}

/** Entity filter for list queries, honouring entity-scoped grants. */
export function entityScope(profile: AccessProfile, permission: string): string[] | null {
  const scopes = profile.permissions.get(permission);
  if (!scopes || scopes.has(null)) return null;   // null = no restriction
  return [...scopes].filter((s): s is string => s !== null);
}
