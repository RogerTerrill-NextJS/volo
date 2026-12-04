-- Compact normalized WebP attachments are consumed in the flight transaction.
create table flight_private.aircraft_photo_uploads (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.memberships(user_id) on delete cascade,
  image bytea not null check (octet_length(image) between 12 and 262144),
  expires_at timestamptz not null default (clock_timestamp() + interval '30 minutes')
);
create index aircraft_photo_uploads_expiration on flight_private.aircraft_photo_uploads(expires_at);
create index aircraft_photo_uploads_owner on flight_private.aircraft_photo_uploads(owner_id);
revoke all on flight_private.aircraft_photo_uploads from public, anon, authenticated, service_role;

-- Normal Supabase projects already have pg_cron from the invitation migration.
do $$
begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('volo-aircraft-photo-expiration','*/5 * * * *',
      'delete from flight_private.aircraft_photo_uploads where expires_at<=clock_timestamp()');
  end if;
end;
$$;

create table public.flight_aircraft_photos (
  flight_id uuid primary key references public.flights(id) on delete cascade,
  upload_id uuid not null unique,
  image bytea not null check (octet_length(image) between 12 and 262144)
);
alter table public.flight_aircraft_photos enable row level security;
revoke all on public.flight_aircraft_photos from public, anon, authenticated, service_role;
grant select (flight_id,image) on public.flight_aircraft_photos to authenticated;
create policy flight_aircraft_photo_read_visible on public.flight_aircraft_photos for select to authenticated
  using (exists (select 1 from public.flights where id = flight_id));

-- Only the server-side image processor can submit normalized bytes. The owner
-- comes from the guarded app request; the database rechecks current eligibility.
create function public.stage_flight_aircraft_photo(p_owner_id uuid,p_image bytea)
returns uuid language plpgsql security definer set search_path='' as $$
declare upload_id uuid;
begin
  perform 1 from public.memberships where user_id=p_owner_id and status='active' for share;
  if not found then raise exception 'Flight photo upload denied' using errcode='42501'; end if;
  perform 1 from public.profiles where user_id=p_owner_id and pilot_designation='licensed' for share;
  if not found then raise exception 'Flight photo upload denied' using errcode='42501'; end if;
  if p_image is null or octet_length(p_image) not between 12 and 262144
    or substring(p_image from 1 for 4)<>decode('52494646','hex')
    or substring(p_image from 9 for 4)<>decode('57454250','hex') then
    raise exception 'Invalid aircraft photo' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('aircraft-photo:'||p_owner_id::text,0));
  delete from flight_private.aircraft_photo_uploads where expires_at<=clock_timestamp();
  if (select count(*) from flight_private.aircraft_photo_uploads where owner_id=p_owner_id)>=8 then
    raise exception 'Too many pending aircraft photos' using errcode='54000';
  end if;
  insert into flight_private.aircraft_photo_uploads(owner_id,image)
  values(p_owner_id,p_image) returning id into upload_id;
  return upload_id;
end;
$$;
revoke all on function public.stage_flight_aircraft_photo(uuid,bytea) from public, anon, authenticated, service_role;
grant execute on function public.stage_flight_aircraft_photo(uuid,bytea) to service_role;

create function flight_private.attach_aircraft_photo(target_flight uuid, source_upload uuid)
returns void language plpgsql set search_path='' as $$
declare photo_bytes bytea;
begin
  delete from flight_private.aircraft_photo_uploads
  where id=source_upload and owner_id=(select auth.uid()) and expires_at>clock_timestamp()
  returning image into photo_bytes;
  if not found then
    raise exception 'Aircraft photo upload required' using errcode='22023';
  end if;
  insert into public.flight_aircraft_photos(flight_id,upload_id,image)
  values(target_flight,source_upload,photo_bytes)
  on conflict (flight_id) do update set upload_id=excluded.upload_id,image=excluded.image;
end;
$$;
revoke all on function flight_private.attach_aircraft_photo(uuid,uuid) from public, anon, authenticated, service_role;

create function public.publish_flight_with_photo(
  p_departure_airport text,p_destination_airport text,p_departure_at timestamptz,
  p_departure_timezone text,p_aircraft_description text,p_pilot_places integer,p_notes text,
  p_visibility public.flight_visibility,p_photo_upload_id uuid,p_recipient_ids uuid[] default null
)
returns uuid language plpgsql security definer set search_path='' as $$
declare created_id uuid;
begin
  if p_visibility='PRIVATE' and p_recipient_ids is not null then
    created_id:=public.create_private_flight(p_departure_airport,p_destination_airport,p_departure_at,
      p_departure_timezone,p_aircraft_description,p_pilot_places,p_notes,p_recipient_ids);
  else
    if cardinality(p_recipient_ids)>0 then
      raise exception 'Invalid private selection' using errcode='22023';
    end if;
    created_id:=public.create_flight(p_departure_airport,p_destination_airport,p_departure_at,
      p_departure_timezone,p_aircraft_description,p_pilot_places,p_notes,p_visibility);
  end if;
  perform flight_private.attach_aircraft_photo(created_id,p_photo_upload_id);
  return created_id;
end;
$$;

create function public.save_flight_with_photo(
  p_flight_id uuid,p_expected_updated_at timestamptz,p_departure_airport text,p_destination_airport text,
  p_departure_at timestamptz,p_departure_timezone text,p_aircraft_description text,p_pilot_places integer,
  p_notes text,p_photo_upload_id uuid default null
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; current_upload uuid; revised_at timestamptz;
begin
  -- The original RPC holds the flight lock and enforces owner, lifecycle,
  -- revision and accepted-participant rules throughout this transaction.
  result:=public.edit_flight(p_flight_id,p_expected_updated_at,p_departure_airport,p_destination_airport,
    p_departure_at,p_departure_timezone,p_aircraft_description,p_pilot_places,p_notes);
  if result->>'code' not in ('updated','already_updated') then return result; end if;
  select upload_id into current_upload from public.flight_aircraft_photos where flight_id=p_flight_id;
  if p_photo_upload_id is null then
    if current_upload is null then raise exception 'Aircraft photo upload required' using errcode='22023'; end if;
    return result;
  end if;
  if p_photo_upload_id=current_upload and result->>'code'='already_updated' then return result; end if;
  if result->>'code'='already_updated' and (result->>'updatedAt')::timestamptz<>p_expected_updated_at then
    return jsonb_build_object('code','flight_conflict');
  end if;
  perform flight_private.attach_aircraft_photo(p_flight_id,p_photo_upload_id);
  if result->>'code'='already_updated' then
    -- Trigger advances the revision when only the photo changed.
    update public.flights set aircraft_description=aircraft_description where id=p_flight_id returning updated_at into revised_at;
    return jsonb_build_object('code','updated','flightId',p_flight_id,'updatedAt',revised_at);
  end if;
  return result;
end;
$$;

revoke all on function public.publish_flight_with_photo(text,text,timestamptz,text,text,integer,text,public.flight_visibility,uuid,uuid[]),
  public.save_flight_with_photo(uuid,timestamptz,text,text,timestamptz,text,text,integer,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.publish_flight_with_photo(text,text,timestamptz,text,text,integer,text,public.flight_visibility,uuid,uuid[]),
  public.save_flight_with_photo(uuid,timestamptz,text,text,timestamptz,text,text,integer,text,uuid) to authenticated;
