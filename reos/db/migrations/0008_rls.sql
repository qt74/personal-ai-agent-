-- 0008_rls.sql — row-level security. Every organisation-scoped table is readable
-- only inside the organisation set on the connection:
--   set local app.organisation_id = '<uuid>';
-- The application sets this per request, after authentication, inside the same
-- transaction as the query. A missing setting matches no rows (fail closed).

create or replace function app_current_org() returns uuid
  language sql stable as $$
    select nullif(current_setting('app.organisation_id', true), '')::uuid;
  $$;

do $$
declare
  t text;
begin
  for t in
    select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'organisation_id'
     where n.nspname = 'public' and c.relkind = 'r'
     order by 1
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$
      create policy %I_org_isolation on %I
        using (organisation_id = app_current_org()
               or (organisation_id is null and app_current_org() is not null))
        with check (organisation_id = app_current_org())
    $p$, t, t);
  end loop;
end
$$;

-- Child tables without their own organisation_id inherit isolation through their parent.
alter table journal_line enable row level security;
alter table journal_line force row level security;
create policy journal_line_org_isolation on journal_line
  using (exists (select 1 from journal_entry e
                  where e.id = journal_line.entry_id
                    and e.organisation_id = app_current_org()))
  with check (exists (select 1 from journal_entry e
                       where e.id = journal_line.entry_id
                         and e.organisation_id = app_current_org()));

alter table payment_allocation enable row level security;
alter table payment_allocation force row level security;
create policy payment_allocation_org_isolation on payment_allocation
  using (exists (select 1 from payment_receipt pr
                  where pr.id = payment_allocation.receipt_id
                    and pr.organisation_id = app_current_org()))
  with check (exists (select 1 from payment_receipt pr
                       where pr.id = payment_allocation.receipt_id
                         and pr.organisation_id = app_current_org()));

alter table building enable row level security;
alter table building force row level security;
create policy building_org_isolation on building
  using (exists (select 1 from property p
                  where p.id = building.property_id and p.organisation_id = app_current_org()))
  with check (exists (select 1 from property p
                       where p.id = building.property_id and p.organisation_id = app_current_org()));

alter table listing_media enable row level security;
alter table listing_media force row level security;
create policy listing_media_org_isolation on listing_media
  using (exists (select 1 from listing l
                  where l.id = listing_media.listing_id and l.organisation_id = app_current_org()))
  with check (exists (select 1 from listing l
                       where l.id = listing_media.listing_id and l.organisation_id = app_current_org()));

alter table message enable row level security;
alter table message force row level security;
create policy message_org_isolation on message
  using (exists (select 1 from conversation c
                  where c.id = message.conversation_id and c.organisation_id = app_current_org()))
  with check (exists (select 1 from conversation c
                       where c.id = message.conversation_id and c.organisation_id = app_current_org()));

-- Role grants carry no organisation_id of their own; they follow the user's.
alter table user_role_grant enable row level security;
alter table user_role_grant force row level security;
create policy user_role_grant_org_isolation on user_role_grant
  using (exists (select 1 from app_user u
                  where u.id = user_role_grant.user_id and u.organisation_id = app_current_org()))
  with check (exists (select 1 from app_user u
                       where u.id = user_role_grant.user_id and u.organisation_id = app_current_org()));

-- Authentication happens before an organisation is known, so the two lookups it
-- needs are security-definer functions with a narrow, fixed result. Nothing else
-- can read across organisations.
create or replace function auth_lookup_user(p_email text)
  returns table (id uuid, organisation_id uuid, email text, full_name text,
                 password_hash text, mfa_secret text, mfa_enforced boolean,
                 locale text, is_active boolean, failed_logins integer, locked_until timestamptz)
  language sql security definer set search_path = public stable as $$
    select u.id, u.organisation_id, u.email, u.full_name, u.password_hash, u.mfa_secret,
           u.mfa_enforced, u.locale, u.is_active, u.failed_logins, u.locked_until
      from app_user u
     where lower(u.email) = lower(p_email);
  $$;

create or replace function auth_lookup_session(p_token_hash text)
  returns table (session_id uuid, user_id uuid, organisation_id uuid, expires_at timestamptz,
                 revoked_at timestamptz, mfa_satisfied boolean, locale text, is_active boolean)
  language sql security definer set search_path = public stable as $$
    select s.id, s.user_id, u.organisation_id, s.expires_at, s.revoked_at,
           s.mfa_satisfied, u.locale, u.is_active
      from user_session s
      join app_user u on u.id = s.user_id
     where s.token_hash = p_token_hash;
  $$;

-- Public marketplace pages are read by anonymous visitors with no organisation set.
-- They read only published listings, through a security-definer function.
create or replace function public_listing_feed(p_limit integer default 200)
  returns table (listing_id uuid, slug text, title_en text, title_ar text,
                 description_en text, description_ar text, asking_rent numeric,
                 rent_period text, available_from date, city text, district text,
                 bedrooms integer, bathrooms integer, area_sqm numeric,
                 unit_type text, latitude numeric, longitude numeric, updated_at timestamptz)
  language sql security definer set search_path = public stable as $$
    select l.id, l.slug, l.title_en, l.title_ar, l.description_en, l.description_ar,
           l.asking_rent, l.rent_period, l.available_from, p.city, p.district,
           u.bedrooms, u.bathrooms, u.area_sqm, u.unit_type, p.latitude, p.longitude, l.updated_at
      from listing l
      join unit u on u.id = l.unit_id
      join property p on p.id = u.property_id
     where l.is_published
       and u.status in ('vacant','reserved')
     order by l.featured desc, l.updated_at desc
     limit greatest(1, least(coalesce(p_limit, 200), 1000));
  $$;

comment on function app_current_org() is
  'Organisation of the current request; set with "set local app.organisation_id". Null matches nothing.';
