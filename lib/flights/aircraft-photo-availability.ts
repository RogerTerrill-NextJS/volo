export function hasAircraftPhoto(attachment:unknown,flightId:string):boolean{
 return Boolean(attachment&&typeof attachment==='object'&&'flight_id' in attachment&&attachment.flight_id===flightId);
}
