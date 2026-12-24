-- 0011_scoped_bypass_policies.sql
-- FORCE ROW LEVEL SECURITY applies to security-definer functions too, so the narrow
-- pre-organisation paths (login, public marketplace) need their own policies. Each is
-- gated by a transaction-local flag that only the named functions set, and each
-- grants the minimum: read published listings, read a user by email, insert an enquiry.

create or replace function app_flag(p_name text) returns boolean
  language sql stable as $$ select coalesce(current_setting(p_name, true), '') = 'on' $$;

-- ------------------------------------------------------------------ authentication
create policy app_user_auth_lookup on app_user for select using (app_flag('app.auth_lookup'));

create or replace function auth_lookup_user(p_email text)
  returns table (id uuid, organisation_id uuid, email text, full_name text,
                 password_hash text, mfa_secret text, mfa_enforced boolean,
                 locale text, is_active boolean, failed_logins integer, locked_until timestamptz)
  language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.auth_lookup', 'on', true);
  return query
    select u.id, u.organisation_id, u.email, u.full_name, u.password_hash, u.mfa_secret,
           u.mfa_enforced, u.locale, u.is_active, u.failed_logins, u.locked_until
      from app_user u where lower(u.email) = lower(p_email);
  perform set_config('app.auth_lookup', '', true);
end;
$$;

create or replace function auth_lookup_session(p_token_hash text)
  returns table (session_id uuid, user_id uuid, organisation_id uuid, expires_at timestamptz,
                 revoked_at timestamptz, mfa_satisfied boolean, locale text, is_active boolean)
  language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.auth_lookup', 'on', true);
  return query
    select s.id, s.user_id, u.organisation_id, s.expires_at, s.revoked_at, s.mfa_satisfied, u.locale, u.is_active
      from user_session s join app_user u on u.id = s.user_id where s.token_hash = p_token_hash;
  perform set_config('app.auth_lookup', '', true);
end;
$$;

-- Login bookkeeping (failed attempts, lockout, last login) for one user id.
create policy app_user_auth_update on app_user for update
  using (app_flag('app.auth_lookup')) with check (app_flag('app.auth_lookup'));

create or replace function auth_record_attempt(p_user_id uuid, p_success boolean) returns void
  language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.auth_lookup', 'on', true);
  if p_success then
    update app_user set failed_logins = 0, locked_until = null, last_login_at = now() where id = p_user_id;
  else
    update app_user set failed_logins = failed_logins + 1,
                        locked_until = case when failed_logins + 1 >= 5 then now() + interval '15 minutes' end
     where id = p_user_id;
  end if;
  perform set_config('app.auth_lookup', '', true);
end;
$$;

-- ------------------------------------------------------------------ public marketplace
create policy listing_public_read on listing for select using (app_flag('app.public') and is_published);
create policy listing_public_touch on listing for update
  using (app_flag('app.public') and is_published) with check (app_flag('app.public') and is_published);
create policy unit_public_read on unit for select
  using (app_flag('app.public') and exists (select 1 from listing l where l.unit_id = unit.id and l.is_published));
create policy property_public_read on property for select
  using (app_flag('app.public') and exists (
    select 1 from unit u join listing l on l.unit_id = u.id where u.property_id = property.id and l.is_published));
create policy enquiry_public_insert on enquiry for insert with check (app_flag('app.public'));

create or replace function public_listing_feed(p_limit integer default 200)
  returns table (listing_id uuid, slug text, title_en text, title_ar text,
                 description_en text, description_ar text, asking_rent numeric,
                 rent_period text, available_from date, city text, district text,
                 bedrooms integer, bathrooms integer, area_sqm numeric,
                 unit_type text, latitude numeric, longitude numeric, updated_at timestamptz)
  language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.public', 'on', true);
  return query
    select l.id, l.slug, l.title_en, l.title_ar, l.description_en, l.description_ar,
           l.asking_rent, l.rent_period, l.available_from, p.city, p.district,
           u.bedrooms, u.bathrooms, u.area_sqm, u.unit_type, round(p.latitude, 3), round(p.longitude, 3), l.updated_at
      from listing l join unit u on u.id = l.unit_id join property p on p.id = u.property_id
     where l.is_published and u.status in ('vacant','reserved')
     order by l.featured desc, l.updated_at desc
     limit greatest(1, least(coalesce(p_limit, 200), 1000));
  perform set_config('app.public', '', true);
end;
$$;

create or replace function public_listing_by_slug(p_slug text)
  returns table (listing_id uuid, organisation_id uuid, unit_id uuid, slug text, title_en text, title_ar text,
                 description_en text, description_ar text, asking_rent numeric, rent_period text,
                 min_lease_months integer, available_from date, city text, district text, bedrooms integer,
                 bathrooms integer, area_sqm numeric, unit_type text, furnishing text, amenities jsonb,
                 latitude numeric, longitude numeric, updated_at timestamptz, is_synthetic boolean)
  language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.public', 'on', true);
  return query
    select l.id, l.organisation_id, u.id, l.slug, l.title_en, l.title_ar, l.description_en, l.description_ar,
           l.asking_rent, l.rent_period, l.min_lease_months, l.available_from, p.city, p.district,
           u.bedrooms, u.bathrooms, u.area_sqm, u.unit_type, u.furnishing, u.amenities,
           round(p.latitude, 3), round(p.longitude, 3), l.updated_at, o.is_synthetic
      from listing l join unit u on u.id = l.unit_id join property p on p.id = u.property_id
      join organisation o on o.id = l.organisation_id
     where l.slug = p_slug and l.is_published and u.status in ('vacant','reserved');
  perform set_config('app.public', '', true);
end;
$$;

create or replace function public_listing_view(p_listing_id uuid) returns void
  language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.public', 'on', true);
  update listing set view_count = view_count + 1 where id = p_listing_id and is_published;
  perform set_config('app.public', '', true);
end;
$$;

create or replace function public_submit_enquiry(
  p_listing_id uuid, p_name text, p_email text, p_phone text, p_lang text, p_message text, p_source text)
  returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_org uuid; v_unit uuid; v_id uuid;
begin
  perform set_config('app.public', 'on', true);
  select l.organisation_id, l.unit_id into v_org, v_unit from listing l where l.id = p_listing_id and l.is_published;
  if v_org is null then raise exception 'listing not available'; end if;
  if length(coalesce(p_name, '')) < 2 or (coalesce(p_email, '') = '' and coalesce(p_phone, '') = '') then
    raise exception 'name and a contact method are required';
  end if;
  insert into enquiry (organisation_id, listing_id, unit_id, name, email, phone, preferred_lang, message, channel, source, routed_to_role)
  values (v_org, p_listing_id, v_unit, left(p_name, 200), nullif(left(p_email, 254), ''), nullif(left(p_phone, 40), ''),
          case when p_lang = 'ar' then 'ar' else 'en' end, left(p_message, 2000), 'web', left(p_source, 100), 'leasing_agent')
  returning id into v_id;
  perform set_config('app.public', '', true);
  return v_id;
end;
$$;
