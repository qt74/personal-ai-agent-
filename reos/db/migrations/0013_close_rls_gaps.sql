-- 0013_close_rls_gaps.sql — three tables without an organisation_id column were not covered
-- by the RLS loop in 0008: organisation, user_session and request_attachment.

-- organisation: an organisation sees only itself. Creating or listing organisations
-- (seed, admin scripts) requires the transaction-local flag app.provisioning.
alter table organisation enable row level security;
alter table organisation force row level security;
create policy organisation_self on organisation
  using (id = app_current_org());
create policy organisation_provisioning on organisation
  using (app_flag('app.provisioning')) with check (app_flag('app.provisioning'));
-- public_listing_by_slug() reads organisation.is_synthetic to label synthetic listings.
create policy organisation_public_read on organisation for select
  using (app_flag('app.public'));

-- user_session: never readable from an organisation-scoped query. Reached only through the
-- security-definer functions below and auth_lookup_session(), which set app.auth_lookup.
alter table user_session enable row level security;
alter table user_session force row level security;
create policy user_session_auth on user_session
  using (app_flag('app.auth_lookup')) with check (app_flag('app.auth_lookup'));

create or replace function session_create(p_user_id uuid, p_token_hash text, p_expires_at timestamptz,
                                          p_ip inet, p_user_agent text, p_mfa_satisfied boolean)
  returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform set_config('app.auth_lookup', 'on', true);
  insert into user_session (user_id, token_hash, expires_at, ip, user_agent, mfa_satisfied)
  values (p_user_id, p_token_hash, p_expires_at, p_ip, left(p_user_agent, 512), p_mfa_satisfied)
  returning id into v_id;
  perform set_config('app.auth_lookup', '', true);
  return v_id;
end;
$$;

create or replace function session_revoke(p_token_hash text) returns void
  language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.auth_lookup', 'on', true);
  update user_session set revoked_at = now() where token_hash = p_token_hash and revoked_at is null;
  perform set_config('app.auth_lookup', '', true);
end;
$$;

create or replace function session_mark_mfa(p_token_hash text) returns void
  language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.auth_lookup', 'on', true);
  update user_session set mfa_satisfied = true
   where token_hash = p_token_hash and revoked_at is null and expires_at > now();
  perform set_config('app.auth_lookup', '', true);
end;
$$;

-- request_attachment: visible only when its maintenance request is (which is RLS-scoped).
alter table request_attachment enable row level security;
alter table request_attachment force row level security;
create policy request_attachment_via_request on request_attachment
  using (exists (select 1 from maintenance_request m where m.id = request_id))
  with check (exists (select 1 from maintenance_request m where m.id = request_id));

-- Public pages must label synthetic data. Exposes one boolean, nothing else.
create or replace function public_any_synthetic() returns boolean
  language plpgsql stable security definer set search_path = public as $$
declare v boolean;
begin
  perform set_config('app.public', 'on', true);
  select coalesce(bool_or(is_synthetic), false) into v from organisation;
  perform set_config('app.public', '', true);
  return v;
end;
$$;
