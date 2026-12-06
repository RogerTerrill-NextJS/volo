create function public.publish_recurring_flights(
  p_departure_airport text,p_destination_airport text,p_departures_at timestamptz[],
  p_departure_timezone text,p_aircraft_description text,p_pilot_places integer,p_notes text,
  p_visibility public.flight_visibility,p_photo_upload_id uuid,p_recipient_ids uuid[] default null
)
returns uuid[] language plpgsql security definer set search_path='' as $$
declare
  departure timestamptz;
  local_departure timestamp;
  first_local timestamp;
  previous_date date;
  first_id uuid;
  created_id uuid;
  created_ids uuid[] := '{}';
  photo_bytes bytea;
begin
  if p_departures_at is null or coalesce(array_ndims(p_departures_at),0)<>1
    or cardinality(p_departures_at) not between 1 and 52 or p_departure_timezone is null then
    raise exception 'Invalid recurring departures' using errcode='22023';
  end if;
  if p_visibility='PRIVATE' and coalesce(cardinality(p_recipient_ids),0)=0 then
    raise exception 'Invalid private selection' using errcode='22023';
  end if;
  foreach departure in array p_departures_at loop
    if departure is null or not isfinite(departure) then
      raise exception 'Invalid recurring departures' using errcode='22023';
    end if;
    local_departure:=departure at time zone p_departure_timezone;
    if first_local is null then first_local:=local_departure; end if;
    if local_departure::time<>first_local::time or local_departure::date<=previous_date then
      raise exception 'Invalid recurring departures' using errcode='22023';
    end if;
    previous_date:=local_departure::date;
  end loop;

  -- The existing publishing function consumes the owned upload and checks access.
  -- Reuse its normalized photo bytes for independently replaceable attachments.
  foreach departure in array p_departures_at loop
    if first_id is null then
      first_id:=public.publish_flight_with_photo(p_departure_airport,p_destination_airport,departure,
        p_departure_timezone,p_aircraft_description,p_pilot_places,p_notes,p_visibility,p_photo_upload_id,p_recipient_ids);
      created_id:=first_id;
      select image into strict photo_bytes from public.flight_aircraft_photos where flight_id=first_id;
    else
      if p_visibility='PRIVATE' then
        created_id:=public.create_private_flight(p_departure_airport,p_destination_airport,departure,
          p_departure_timezone,p_aircraft_description,p_pilot_places,p_notes,p_recipient_ids);
      else
        created_id:=public.create_flight(p_departure_airport,p_destination_airport,departure,
          p_departure_timezone,p_aircraft_description,p_pilot_places,p_notes,p_visibility);
      end if;
      insert into public.flight_aircraft_photos(flight_id,upload_id,image)
      values(created_id,gen_random_uuid(),photo_bytes);
    end if;
    created_ids:=array_append(created_ids,created_id);
  end loop;
  return created_ids;
end;
$$;

revoke all on function public.publish_recurring_flights(text,text,timestamptz[],text,text,integer,text,public.flight_visibility,uuid,uuid[])
  from public,anon,authenticated,service_role;
grant execute on function public.publish_recurring_flights(text,text,timestamptz[],text,text,integer,text,public.flight_visibility,uuid,uuid[])
  to authenticated;
