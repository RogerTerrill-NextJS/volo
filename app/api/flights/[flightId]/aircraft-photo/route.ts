import {readFlightAircraftPhoto} from '../../../../../lib/flights/aircraft-photo-route';

export const runtime='nodejs';
export async function GET(_request:Request,{params}:{params:Promise<{flightId:string}>}){
 return readFlightAircraftPhoto((await params).flightId);
}
