-- Apply after the compatible flight photo frontend serves production.
-- Once the new photo-aware RPCs are live, close the legacy mutation entry points.
revoke execute on function public.create_flight(text,text,timestamptz,text,text,integer,text,public.flight_visibility),
  public.create_private_flight(text,text,timestamptz,text,text,integer,text,uuid[]),
  public.edit_flight(uuid,timestamptz,text,text,timestamptz,text,text,integer,text) from authenticated;
