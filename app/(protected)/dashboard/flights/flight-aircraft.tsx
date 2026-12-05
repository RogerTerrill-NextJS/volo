import {formatAircraftDescription} from '../../../../lib/flights/aircraft-description';
import type {FeedFlight} from '../../../../lib/flights/feed-query';
import AircraftPhoto from './aircraft-photo';

export default function FlightAircraft({flight}:{flight:Pick<FeedFlight,'id'|'aircraft_description'|'photoAvailable'>}){
 return <div>
  <dt className="text-sm text-zinc-600">Aircraft</dt>
  <dd className="mt-1 flex flex-wrap items-center gap-3">
   {flight.photoAvailable&&<AircraftPhoto src={`/api/flights/${flight.id}/aircraft-photo`} alt="Aircraft for this flight"
    className="h-auto w-28 max-w-full rounded-lg object-contain sm:w-36"/>}
   <span className="min-w-0">{formatAircraftDescription(flight.aircraft_description)}</span>
  </dd>
 </div>;
}
