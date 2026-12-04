import 'server-only';
import {runMutation} from '../auth/mutation';
import {MutationInputError} from '../auth/mutation-request';
import {getAccess} from '../auth/access';
import {applyPrivateResponseHeaders} from '../http/private-response';
import {normalizeProfilePhoto,readProfilePhoto} from '../profiles/photo-image';
import {photoServiceClient} from '../profiles/photo-service';
import {flightMutationClient} from './client';
import {aircraftPhotoId,aircraftPhotoMaxBytes,aircraftPhotoTypes} from './aircraft-photo-input';

const storedPhotoMaxBytes=262_144;
type UploadResult={code:'uploaded';uploadId:string}|{code:'invalid_image'|'upload_limit'|'forbidden'|'unavailable'};

function privateHeaders(){
 const headers=new Headers();
 applyPrivateResponseHeaders(headers);
 headers.set('X-Content-Type-Options','nosniff');
 return headers;
}

export async function uploadFlightAircraftPhoto(request:Request):Promise<Response>{
 const mime=request.headers.get('content-type')??'';
 const outcome=await runMutation<Uint8Array,UploadResult>(request.headers,async()=>{
  if(!aircraftPhotoTypes.some(type=>type===mime))throw new MutationInputError('unsupported_media_type');
  if(Number(request.headers.get('content-length'))>aircraftPhotoMaxBytes)throw new MutationInputError('too_large');
  try{return await readProfilePhoto(new Response(request.body),aircraftPhotoMaxBytes);}
  catch{throw new MutationInputError('invalid_input');}
 },{
  allowedRoles:['member','admin'],
  requireCompleteProfile:true,
  parse(value){return value instanceof Uint8Array?{ok:true,value}:{ok:false};},
  authorize(){return true;},
  async effect(member,source){
   let image:Uint8Array;
   try{image=await normalizeProfilePhoto(source,mime,{opaque:true});}
   catch{return {code:'invalid_image'} as const;}
   if(image.byteLength>storedPhotoMaxBytes)return {code:'invalid_image'};
   try{
    const result=await photoServiceClient().rpc('stage_flight_aircraft_photo',{
     p_owner_id:member.userId,p_image:'\\x'+Buffer.from(image).toString('hex'),
    }).retry(false);
    if(result.error?.code==='22023')return {code:'invalid_image'};
    if(result.error?.code==='54000')return {code:'upload_limit'} as const;
    if(result.error?.code==='42501')return {code:'forbidden'} as const;
    const uploadId=aircraftPhotoId(result.data);
    return !result.error&&uploadId?{code:'uploaded',uploadId} as const:{code:'unavailable'} as const;
   }catch{return {code:'unavailable'} as const;}
  },
 });
 const result=outcome.ok?outcome.data:{code:outcome.code};
 const statuses:Record<string,number>={uploaded:200,unauthenticated:401,forbidden:403,profile_required:403,too_large:413,
  unsupported_media_type:415,invalid_input:400,invalid_image:422,upload_limit:429};
 return Response.json(result,{status:statuses[result.code]??503,headers:privateHeaders()});
}

export async function readFlightAircraftPhoto(rawId:string):Promise<Response>{
 const headers=privateHeaders();
 const flightId=aircraftPhotoId(rawId);
 if(!flightId)return new Response(null,{status:404,headers});
 const access=await getAccess();
 if(access.status!=='authorized')return new Response(null,{status:access.status==='unavailable'?503:404,headers});
 try{
  // The ordinary session query inherits the visibility policy of the flight.
  const result=await(await flightMutationClient()).from('flight_aircraft_photos')
   .select('flight_id,image').eq('flight_id',flightId).retry(false).maybeSingle();
  if(result.error)return new Response(null,{status:503,headers});
  if(result.data?.flight_id!==flightId)return new Response(null,{status:404,headers});
  const image=result.data.image;
  if(typeof image!=='string'||image.length<26||image.length>2+2*storedPhotoMaxBytes||image.length%2!==0||!/^\\x[a-f0-9]+$/i.test(image))
   return new Response(null,{status:503,headers});
  const viewer=await getAccess();
  if(viewer.status!=='authorized'||viewer.member.userId!==access.member.userId)return new Response(null,{status:404,headers});
  headers.set('Content-Type','image/webp');
  return new Response(Buffer.from(image.slice(2),'hex'),{headers});
 }catch{return new Response(null,{status:503,headers});}
}
