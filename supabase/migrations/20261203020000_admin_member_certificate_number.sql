-- Return the private certificate number only on an individual admin record.
create function public.admin_get_member_details(p_target_id uuid)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  viewer uuid := (select auth.uid());
  result jsonb;
begin
  perform 1 from public.memberships
  where user_id = viewer and role = 'admin' and status = 'active' for share;
  if not found then
    raise exception 'Member administration unavailable' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'userId', m.user_id,
    'displayName', p.display_name,
    'pplCertificateNumber', p.ppl_certificate_number
  ) into result
  from public.memberships m
  left join public.profiles p using (user_id)
  where m.user_id = p_target_id;

  return result;
end;
$$;

revoke all on function public.admin_get_member_details(uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_get_member_details(uuid) to authenticated;
