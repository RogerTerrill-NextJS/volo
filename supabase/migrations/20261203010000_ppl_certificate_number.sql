-- Existing profiles may retain NULL until their owner next saves the profile.
alter table public.profiles
  add column ppl_certificate_number text
  constraint profiles_ppl_certificate_number check (
    char_length(ppl_certificate_number) between 1 and 80
    -- Match the whitespace removed by JavaScript String.trim().
    and ppl_certificate_number = btrim(
      ppl_certificate_number,
      U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'
    )
    and ppl_certificate_number !~ E'[\\r\\n]'
  );

-- Active members can still read shared profile fields, but the new column is private.
revoke select on public.profiles from authenticated;
grant select (
  user_id, display_name, home_airport, pilot_designation, certificates, ratings,
  aircraft_access, flying_interests, bio, photo_storage_path, photo_revision, created_at, updated_at
) on public.profiles to authenticated;
grant insert (ppl_certificate_number), update (ppl_certificate_number)
  on public.profiles to authenticated;

create policy profiles_certificate_required_on_insert
  on public.profiles as restrictive for insert to authenticated
  with check (ppl_certificate_number is not null);
create policy profiles_certificate_required_on_update
  on public.profiles as restrictive for update to authenticated
  with check (ppl_certificate_number is not null);

create function public.get_own_ppl_certificate_number()
returns text
language sql stable security definer
set search_path = ''
as $$
  select p.ppl_certificate_number
  from public.profiles p
  join public.memberships m using (user_id)
  where p.user_id = (select auth.uid()) and m.status = 'active'
$$;

revoke all on function public.get_own_ppl_certificate_number() from public, anon, authenticated, service_role;
grant execute on function public.get_own_ppl_certificate_number() to authenticated;
