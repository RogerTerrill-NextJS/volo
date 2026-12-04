# VOLO-248 flight aircraft photo release

Apply the two migrations at different points in the manually promoted app release. Deploy Previews and production use the same hosted Supabase project.

1. Apply only `20261203030000_flight_aircraft_photos.sql` from an isolated checkout or CLI work directory containing the reviewed migration history through that file. Confirm the hosted dry run lists only this migration. It creates private upload staging, the photo-aware save functions, and access-controlled photo reads. The current production app can still use its existing flight save functions.
2. Verify signed-in photo reads and private audience checks on the shared preview. Exercise uploads, replacement, publishing, and legacy edits in the disposable local Supabase stack. Keep the production Supabase secret out of preview configuration. Stage the reviewed production build and promote it manually.
3. Verify the production flight form and photo read before applying `20261203040000_require_flight_aircraft_photos.sql` from the full reviewed checkout. Confirm the dry run lists only this second migration. It removes the authenticated grants for the three legacy flight save functions, so users cannot bypass the photo requirement by calling them directly.
4. Verify the hosted migration history, current deployment commit, and signed-in flight publish and edit behavior separately.

If the prior app build must serve production again after step 3, restore its three authenticated function grants before rolling back the frontend. Leave the photo tables, new RPCs, and read policies in place to preserve uploaded photos. Record the temporary grant change and remove those grants again when the photo-aware build returns.
