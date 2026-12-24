-- 0010_public_marketplace.sql — the only two paths by which anonymous visitors touch
-- the database: read one published listing, and submit an enquiry against one.

create or replace function public_listing_by_slug(p_slug text)
  returns table (listing_id uuid, organisation_id uuid, unit_id uuid, slug text, title_en text, title_ar text,
                 description_en text, description_ar text, asking_rent numeric, rent_period text,
                 min_lease_months integer, available_from date, city text, district text, bedrooms integer,
                 bathrooms integer, area_sqm numeric, unit_type text, furnishing text, amenities jsonb,
                 latitude numeric, longitude numeric, updated_at timestamptz, is_synthetic boolean)
  language sql security definer set search_path = public stable as $$
    select l.id, l.organisation_id, u.id, l.slug, l.title_en, l.title_ar, l.description_en, l.description_ar,
           l.asking_rent, l.rent_period, l.min_lease_months, l.available_from, p.city, p.district,
           u.bedrooms, u.bathrooms, u.area_sqm, u.unit_type, u.furnishing, u.amenities,
           round(p.latitude, 3), round(p.longitude, 3),   -- approximate location only on public pages
           l.updated_at, o.is_synthetic
      from listing l
      join unit u on u.id = l.unit_id
      join property p on p.id = u.property_id
      join organisation o on o.id = l.organisation_id
     where l.slug = p_slug and l.is_published and u.status in ('vacant','reserved');
  $$;

create or replace function public_submit_enquiry(
  p_listing_id uuid, p_name text, p_email text, p_phone text, p_lang text, p_message text, p_source text)
  returns uuid
  language plpgsql security definer set search_path = public as $$
declare
  v_org uuid;
  v_unit uuid;
  v_id uuid;
begin
  select l.organisation_id, l.unit_id into v_org, v_unit
    from listing l where l.id = p_listing_id and l.is_published;
  if v_org is null then
    raise exception 'listing not available';
  end if;
  if length(coalesce(p_name, '')) < 2 or (coalesce(p_email, '') = '' and coalesce(p_phone, '') = '') then
    raise exception 'name and a contact method are required';
  end if;
  insert into enquiry (organisation_id, listing_id, unit_id, name, email, phone, preferred_lang, message, channel, source, routed_to_role)
  values (v_org, p_listing_id, v_unit, left(p_name, 200), nullif(left(p_email, 254), ''), nullif(left(p_phone, 40), ''),
          case when p_lang = 'ar' then 'ar' else 'en' end, left(p_message, 2000), 'web', left(p_source, 100), 'leasing_agent')
  returning id into v_id;
  update listing set view_count = view_count where id = p_listing_id;  -- touch for freshness ordering
  return v_id;
end;
$$;

create or replace function public_listing_view(p_listing_id uuid) returns void
  language sql security definer set search_path = public as $$
    update listing set view_count = view_count + 1 where id = p_listing_id and is_published;
  $$;
