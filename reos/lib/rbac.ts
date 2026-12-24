/**
 * Role-based access control. Permissions are resolved from the database on each
 * request (cached per request only), and every grant is scoped either to the whole
 * organisation or to one legal entity. A check always asks two questions:
 *   1. does this user hold the permission at all?
 *   2. does the grant that carries it cover the legal entity being touched?
 */
import { cache } from 'react';
import { orgQuery } from './db';
import { ForbiddenError, type SessionUser } from './auth';

export type Grant = { roleCode: string; legalEntityId: string | null; permissions: string[] };
export type AccessProfile = {
  userId: string;
  organisationId: string;
  roles: string[];
  /** permission code -> entity ids it covers; null inside the set means "all entities" */
  permissions: Map<string, Set<string | null>>;
};

type GrantRow = { role_code: string; legal_entity_id: string | null; permission_code: string };

/** Builds an access profile from grant rows (shared by the loader and the page context). */
export function buildAccessProfile(session: SessionUser, rows: GrantRow[]): AccessProfile {
  const permissions = new Map<string, Set<string | null>>();
  const roles = new Set<string>();
  for (const row of rows) {
    roles.add(row.role_code);
    const scopes = permissions.get(row.permission_code) ?? new Set<string | null>();
    scopes.add(row.legal_entity_id);
    permissions.set(row.permission_code, scopes);
  }
  return { userId: session.userId, organisationId: session.organisationId, roles: [...roles], permissions };
}

export const GRANTS_SQL = `select g.role_code, g.legal_entity_id, rp.permission_code
       from user_role_grant g
       join role_permission rp on rp.role_code = g.role_code
      where g.user_id = $1 and g.revoked_at is null`;

export const loadAccessProfile = cache(async (session: SessionUser): Promise<AccessProfile> => {
  const rows = await orgQuery<GrantRow>(session.organisationId, GRANTS_SQL, [session.userId]);
  return buildAccessProfile(session, rows);
});

export function can(profile: AccessProfile, permission: string, legalEntityId?: string | null): boolean {
  const scopes = profile.permissions.get(permission);
  if (!scopes) return false;
  if (scopes.has(null)) return true;              // organisation-wide grant
  if (!legalEntityId) return false;               // entity-scoped grant, no entity given
  return scopes.has(legalEntityId);
}

export function requirePermission(
  profile: AccessProfile,
  permission: string,
  legalEntityId?: string | null,
): void {
  if (!can(profile, permission, legalEntityId)) {
    throw new ForbiddenError(
      `Permission ${permission} is required${legalEntityId ? ` for this legal entity` : ''}.`,
    );
  }
}

/** Legal entities a user may see at all, for scoping list queries. */
export async function visibleEntityIds(session: SessionUser): Promise<string[] | 'all'> {
  const profile = await loadAccessProfile(session);
  const scopes = new Set<string | null>();
  for (const set of profile.permissions.values()) for (const s of set) scopes.add(s);
  if (scopes.has(null)) return 'all';
  return [...scopes].filter((s): s is string => s !== null);
}
