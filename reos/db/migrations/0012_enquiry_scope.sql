-- 0012_enquiry_scope.sql — an anonymous enquiry is written inside the listing's own
-- organisation scope rather than through a broad insert policy.
drop policy if exists enquiry_public_insert on enquiry;

create or replace function public_submit_enquiry(
  p_listing_id uuid, p_name text, p_email text, p_phone text, p_lang text, p_message text, p_source text)
  returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_org uuid; v_unit uuid; v_id uuid;
begin
  perform set_config('app.public', 'on', true);
  select l.organisation_id, l.unit_id into v_org, v_unit from listing l where l.id = p_listing_id and l.is_published;
  perform set_config('app.public', '', true);
  if v_org is null then raise exception 'listing not available'; end if;
  if length(coalesce(p_name, '')) < 2 or (coalesce(p_email, '') = '' and coalesce(p_phone, '') = '') then
    raise exception 'name and a contact method are required';
  end if;
  perform set_config('app.organisation_id', v_org::text, true);
  insert into enquiry (organisation_id, listing_id, unit_id, name, email, phone, preferred_lang, message, channel, source, routed_to_role)
  values (v_org, p_listing_id, v_unit, left(p_name, 200), nullif(left(p_email, 254), ''), nullif(left(p_phone, 40), ''),
          case when p_lang = 'ar' then 'ar' else 'en' end, left(p_message, 2000), 'web', left(p_source, 100), 'leasing_agent')
  returning id into v_id;
  perform set_config('app.organisation_id', '', true);
  return v_id;
end;
$$;
