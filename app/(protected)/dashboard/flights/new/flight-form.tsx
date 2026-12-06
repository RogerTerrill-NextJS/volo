'use client';
import {useActionState,useEffect,useRef,useState,type FormEvent} from 'react';
import {duplicateFlightHref,emptyFlightForm,type FlightFormState} from '../../../../../lib/flights/form-state';
import type {FlightField} from '../../../../../lib/flights/validation';
import {validateFlightPosting} from '../../../../../lib/flights/recipients';
import RecipientPicker,{type SelectedPilot} from './recipient-picker';
import {validateEditInput} from '../../../../../lib/flights/edit-input';
import {openDepartureTimePicker} from '../../../../../lib/flights/time-picker';
import {aircraftPhotoId,aircraftPhotoRequired,aircraftPhotoTypes,validAircraftPhoto} from '../../../../../lib/flights/aircraft-photo-input';
import AircraftPhoto from '../aircraft-photo';
import RecurrenceFields,{departureBasis,departureBasisFields,type ScheduleReview} from './recurrence-fields';
import FlightDateInput from './flight-date-input';

const inputClass='w-full min-w-0 rounded-lg border border-zinc-300 bg-transparent px-3 py-3 text-base focus-visible:outline-2 focus-visible:outline-offset-2';
type Feedback={fieldErrors:FlightFormState['fieldErrors'];message:string};
type PhotoSelection={revision:number;file:File|null;preview:string|null;uploadId:string|null;uploading:boolean;error:string|null};
const emptyPhoto=(revision:number):PhotoSelection=>({revision,file:null,preview:null,uploadId:null,uploading:false,error:null});
const photoFormatHelp='Choose a non-animated JPEG, PNG, or WebP image up to 3 MB.';
const newFlightHref='/dashboard/flights/new';

function VisibilityChoice({visibility,onChange,error}:{visibility:string;onChange:(value:string)=>void;error?:string}){
 return <fieldset id="flight-visibility" tabIndex={-1} aria-invalid={error?true:undefined} aria-describedby={`flight-visibility-help${error?' flight-visibility-error':''}`} className="min-w-0 space-y-3 rounded-xl border border-zinc-200 p-4">
  <legend className="px-1 text-sm font-medium">Who can see this flight? (required)</legend>
  <p id="flight-visibility-help" className="text-sm text-zinc-600">Choose one audience before publishing.</p>
  <label className="flex min-h-11 items-start gap-3 py-2">
   <input type="radio" name="visibility" value="NETWORK" required checked={visibility==='NETWORK'} onChange={()=>onChange('NETWORK')} aria-describedby="flight-network-help" className="mt-1 h-5 w-5 shrink-0"/>
   <span><span className="block font-medium">Network</span><span id="flight-network-help" className="text-sm text-zinc-600">All active Volo members can see this flight.</span></span>
  </label>
  <label className="flex min-h-11 items-start gap-3 py-2">
   <input type="radio" name="visibility" value="PRIVATE" required checked={visibility==='PRIVATE'} onChange={()=>onChange('PRIVATE')} aria-describedby="flight-private-help" className="mt-1 h-5 w-5 shrink-0"/>
   <span><span className="block font-medium">Private</span><span id="flight-private-help" className="text-sm text-zinc-600">Only you and your selected pilots can see this flight.</span></span>
  </label>
  {error&&<p id="flight-visibility-error" className="text-sm text-red-700">{error}</p>}
 </fieldset>;
}

export default function FlightForm({publish,edit,duplicate}:{publish:(previous:FlightFormState,form:FormData)=>Promise<FlightFormState>;edit?:{flightId:string;initial:FlightFormState;acceptedCount:number;photoAvailable?:boolean;visibility:'NETWORK'|'PRIVATE'};duplicate?:{sourceId:string;initial:FlightFormState}}){
 const permalink=edit?`/dashboard/flights/${edit.flightId}/edit`:duplicate?duplicateFlightHref(duplicate.sourceId):newFlightHref;
 const [state,action,pending]=useActionState(publish,edit?.initial??duplicate?.initial??emptyFlightForm,permalink);
 const [recurring,setRecurring]=useState(false);
 const [series,setSeries]=useState<{revision:number;review:ScheduleReview|null}>({revision:state.revision,review:null});
 const review=series.revision===state.revision?series.review:null;
 const [audience,setAudience]=useState<{revision:number;visibility:string;selected:SelectedPilot[]}>({revision:state.revision,visibility:state.values.visibility??'',selected:state.recipientIds.map(user_id=>({user_id,display_name:`Selected pilot ${user_id}`,home_airport:''}))});
 // Keep only server-returned IDs after validation, with labels from our existing query results.
 if(audience.revision!==state.revision)setAudience({revision:state.revision,visibility:state.values.visibility??'',selected:state.recipientIds.map(user_id=>audience.selected.find(pilot=>pilot.user_id===user_id)??{user_id,display_name:`Selected pilot ${user_id}`,home_airport:''})});
 const [photo,setPhoto]=useState<PhotoSelection>(()=>emptyPhoto(state.revision));
 if(photo.revision!==state.revision)
  setPhoto({...photo,revision:state.revision,...(state.fieldErrors.aircraft_photo?{uploadId:null,error:state.fieldErrors.aircraft_photo}:{})});
 useEffect(()=>()=>{if(photo.preview)URL.revokeObjectURL(photo.preview);},[photo.preview]);

 async function uploadPhoto(file:File,preview:string|null){
  if(!validAircraftPhoto(file)){
   setPhoto({...emptyPhoto(state.revision),file,error:photoFormatHelp});
   return;
  }
  setPhoto({revision:state.revision,file,preview,uploadId:null,uploading:true,error:null});
  try{
   const response=await fetch('/api/flights/aircraft-photo',{method:'POST',body:file,headers:{'Content-Type':file.type},signal:AbortSignal.timeout(25000)});
   const body=await response.json();
   const uploadId=aircraftPhotoId(body.uploadId);
   if(response.ok&&body.code==='uploaded'&&uploadId){
    setPhoto({revision:state.revision,file,preview,uploadId,uploading:false,error:null});
    return;
   }
   const error=body.code==='invalid_image'||response.status===413?photoFormatHelp
    :body.code==='upload_limit'?'Too many photos are waiting to be used. Try again in 30 minutes.'
    :'The photo could not be uploaded. Try again.';
   setPhoto({revision:state.revision,file,preview,uploadId:null,uploading:false,error});
  }catch{
   setPhoto({revision:state.revision,file,preview,uploadId:null,uploading:false,error:'The photo could not be uploaded. Try again.'});
  }
 }
 const [local,setLocal]=useState<Feedback|null>(null);
 const feedback=useRef<HTMLDivElement>(null),submitting=useRef(false),departureTime=useRef<HTMLInputElement>(null);
 const errors={...(local?.fieldErrors??state.fieldErrors)};
 if(photo.uploadId)delete errors.aircraft_photo;
 const message=local?.message??state.message;
 const blocked=state.status!=='editing';
 useEffect(()=>{submitting.current=false;if(state.message)feedback.current?.focus();},[state]);
 useEffect(()=>{if(local)feedback.current?.focus();},[local]);
 function submit(event:FormEvent<HTMLFormElement>){
  if(pending||submitting.current||blocked){event.preventDefault();return;}
  const fields=new FormData(event.currentTarget);
  if(recurring&&(!review||review.basis!==departureBasis(fields))){
   event.preventDefault();setLocal({fieldErrors:{series_dates:'Review the departure dates before posting.'},message:'Review the departure dates.'});return;
  }
  if(!photo.uploadId&&(!edit?.photoAvailable||photo.file)){
   event.preventDefault();
   setLocal({fieldErrors:{aircraft_photo:photo.error??(photo.uploading?'Wait for the aircraft photo to finish uploading.':aircraftPhotoRequired)},message:'Check the aircraft photo.'});
   return;
  }
  const raw=Object.fromEntries([...fields].filter(([key])=>!key.startsWith('$ACTION_')));
  const validated=edit?validateEditInput(raw):validateFlightPosting(raw,Date.now(),true);
  if(!validated.ok){event.preventDefault();setLocal(validated);return;}
  if(edit&&'input' in validated&&validated.input.value.pilot_places<edit.acceptedCount){event.preventDefault();setLocal({fieldErrors:{pilot_places:'Capacity cannot be below the accepted pilot count.'},message:'Check the joining-pilot capacity.'});return;}
  submitting.current=true;setLocal(null);
 }
 function description(field:FlightField){return `flight-${field}-help${errors[field]?` flight-${field}-error`:''}`;}
 function error(field:FlightField){return errors[field]&&<p id={`flight-${field}-error`} className="text-sm text-red-700">{errors[field]}</p>;}
 function input(field:Exclude<FlightField,'departure_occurrence'|'visibility'|'notes'>,label:string,help:string,type='text'){
  const readOnly=Boolean(edit&&edit.acceptedCount>0&&field!=='pilot_places');
  const value=state.values[field]??'';
  return <div className="min-w-0 space-y-2">
   <label htmlFor={`flight-${field}`} className="block text-sm font-medium">{label} (required)</label>
   {type==='date'?<FlightDateInput id={`flight-${field}`} name={field} defaultValue={value} required readOnly={readOnly}
    label="Choose departure date" className={inputClass} invalid={Boolean(errors[field])} describedBy={description(field)}
    onDateSelected={()=>{if(review)setSeries({revision:state.revision,review:null});}}/>
   :<input ref={type==='time'?departureTime:undefined} id={`flight-${field}`} name={field} type={type} required readOnly={readOnly} defaultValue={type==='time'?value.slice(0,5):value} autoComplete="off"
    autoCapitalize={field.endsWith('airport')?'characters':'off'} step={type==='time'?'60':type==='number'?'1':undefined} min={type==='number'?'1':undefined} max={type==='number'?'2147483647':undefined}
    inputMode={type==='number'?'numeric':undefined} list={field==='departure_timezone'?'flight-timezones':undefined}
    placeholder={field==='departure_timezone'?'America/Los_Angeles':field.endsWith('airport')?'KPAO':field==='aircraft_description'?'1972 Cessna 172L':undefined}
    aria-invalid={errors[field]?true:undefined} aria-describedby={description(field)} className={inputClass}/>}
   {type==='time'&&!readOnly&&<button type="button" aria-controls="flight-departure_local_time"
    onClick={()=>openDepartureTimePicker(departureTime.current)}
    className="inline-flex min-h-11 items-center rounded-lg border border-zinc-300 px-3 py-2 text-sm font-medium hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2">Choose departure time</button>}
   <p id={`flight-${field}-help`} className="text-sm text-zinc-600">{help}</p>{error(field)}
  </div>;
 }
 return <div className="w-full max-w-xl min-w-0 space-y-6">
  {edit&&<section aria-labelledby="edit-guidance" className="space-y-3 rounded-xl border border-zinc-300 p-4"><h2 id="edit-guidance" className="font-semibold">Allowed changes</h2><p>{edit.acceptedCount>0?`${edit.acceptedCount} accepted pilot${edit.acceptedCount===1?'':'s'}. You can update notes, capacity or the photo of the listed aircraft. Cancel and repost the flight to change airports, departure time, timezone or aircraft.`:'You can update the flight plan, notes and capacity. If a pilot is accepted before you save, material changes will require cancellation and reposting.'}</p><p>Capacity must stay at or above the accepted pilot count. Visibility remains {edit.visibility==='PRIVATE'?'Private':'Network'}; audience and status are unchanged by editing.</p></section>}
  <div ref={feedback} tabIndex={-1} role={message?(['created','updated'].includes(state.status)&&!local?'status':'alert'):undefined} className="space-y-3 break-words empty:hidden">
   {message&&<p>{message}</p>}
   {Object.keys(errors).length>0&&<ul className="list-disc space-y-2 pl-5">{Object.entries(errors).map(([field,text])=><li key={field}><a href={`#flight-${field}`} className="underline underline-offset-4">{text}</a></li>)}</ul>}
   {state.status==='created'&&<><a href={`/dashboard/flights/${state.flightId}`} className="inline-flex min-h-11 items-center underline underline-offset-4">View published flight</a><p className="text-sm">Flight reference: <span className="break-all">{state.flightId}</span></p><a href={newFlightHref} className="inline-block py-3 underline underline-offset-4">Post another flight</a></>}
   {state.status==='denied'&&<a href="/onboarding" className="inline-block py-3 underline underline-offset-4">Complete your profile</a>}
   {edit&&state.status==='updated'&&<a href={`/dashboard/flights/${edit.flightId}`} className="inline-flex min-h-11 items-center underline">View updated flight</a>}
  </div>
  {edit&&blocked&&<form action={permalink} method="get"><button type="submit" className="min-h-11 underline">{state.status==='updated'?'Edit this flight again':'Reload current flight'}</button></form>}
  {!['created','updated'].includes(state.status)&&<form key={state.revision} action={action} onSubmit={submit} onInput={event=>{
   const field=event.target;
   if(review&&(field instanceof HTMLInputElement||field instanceof HTMLSelectElement)&&
    departureBasisFields.includes(field.name))
    setSeries({revision:state.revision,review:null});
  }} noValidate aria-busy={pending} className="space-y-6">
   <fieldset disabled={pending||blocked} className="min-w-0 space-y-6 disabled:opacity-70">
    <legend className="sr-only">Flight details</legend>
    {edit?<><input type="hidden" name="flight_id" value={edit.flightId}/><input type="hidden" name="expected_updated_at" value={state.expectedUpdatedAt??edit.initial.expectedUpdatedAt}/></>:<><VisibilityChoice visibility={audience.visibility} onChange={visibility=>{setAudience({...audience,visibility,selected:visibility==='PRIVATE'?audience.selected:[]});setLocal(null);}} error={errors.visibility}/>{audience.visibility==='PRIVATE'&&<RecipientPicker selected={audience.selected} onChange={selected=>{setAudience({...audience,selected});setLocal(null);}} error={errors.recipient_ids}/>}</>}
    {input('departure_airport','Departure airport','Airport identifier, 2–8 letters or numbers.')}
    {input('destination_airport','Destination airport','Airport identifier. It can be the same as your departure airport.')}
    <div className="grid min-w-0 gap-6 sm:grid-cols-2">
     {input('departure_local_date','Departure date','The calendar date at the departure airport.','date')}
     {input('departure_local_time','Departure time','Local time at the departure airport.','time')}
    </div>
    {input('departure_timezone','Departure timezone','Enter a named timezone such as America/Los_Angeles, or UTC. Your device timezone is not used.')}
    <datalist id="flight-timezones">{['America/Los_Angeles','America/Denver','America/Chicago','America/New_York','Pacific/Honolulu','America/Anchorage','Europe/London','UTC'].map(zone=><option key={zone} value={zone}/>)}</datalist>
    <div className="space-y-2">
     <label htmlFor="flight-departure_occurrence" className="block text-sm font-medium">Repeated local time (only when required)</label>
     {edit&&edit.acceptedCount>0&&<input type="hidden" name="departure_occurrence" value={state.values.departure_occurrence??''}/>}
     <select disabled={Boolean(edit&&edit.acceptedCount>0)} id="flight-departure_occurrence" name="departure_occurrence" defaultValue={state.values.departure_occurrence??''} aria-describedby={description('departure_occurrence')} aria-invalid={errors.departure_occurrence?true:undefined} className={inputClass}>
      <option value="">No occurrence selected</option><option value="earlier">Earlier occurrence</option><option value="later">Later occurrence</option>
     </select>
     <p id="flight-departure_occurrence-help" className="text-sm text-zinc-600">When clocks move back, a local time can occur twice. If prompted, choose the earlier or later occurrence. Times skipped by a clock change cannot be posted.</p>{error('departure_occurrence')}
    </div>
    {!edit&&<RecurrenceFields enabled={recurring} setEnabled={setRecurring} review={review}
     setReview={next=>{setSeries({revision:state.revision,review:next});setLocal(null);}} error={errors.series_dates}/>}
    {recurring&&review&&<input type="hidden" name="series_dates" value={JSON.stringify(review.dates)}/>}
    <div className="grid min-w-0 gap-6 sm:grid-cols-2">
    {input('aircraft_description','Aircraft','Enter the year, manufacturer, and model when known, in that order. Up to 500 characters.')}
    <div className="space-y-2">
     <label htmlFor="flight-aircraft_photo" className="block text-sm font-medium">Aircraft photo{edit?.photoAvailable?'':' (required)'}</label>
     <p id="flight-aircraft-photo-help" className="text-sm text-zinc-600">{photoFormatHelp}</p>
     <input type="file" id="flight-aircraft_photo" accept={aircraftPhotoTypes.join(',')} disabled={photo.uploading}
      aria-describedby={'flight-aircraft-photo-help'+(photo.error||errors.aircraft_photo?' flight-aircraft-photo-error':'')}
      aria-required={!edit?.photoAvailable} aria-invalid={photo.error||errors.aircraft_photo?true:undefined} className={inputClass}
      onChange={event=>{
       const file=event.currentTarget.files?.[0];
       event.currentTarget.value='';
       if(!file)return;
       setLocal(null);
       void uploadPhoto(file,validAircraftPhoto(file)?URL.createObjectURL(file):null);
      }}/>
     {photo.uploadId&&<input type="hidden" name="aircraft_photo" value={photo.uploadId}/>}
     {(photo.preview||edit?.photoAvailable)&&(
      <AircraftPhoto src={photo.preview??`/api/flights/${edit?.flightId}/aircraft-photo`} alt={photo.preview?'Selected aircraft photo':'Current aircraft photo'}
       className="h-auto w-full max-w-64 rounded-xl object-contain"/>)}
     {photo.uploading&&<p role="status">Uploading aircraft photo…</p>}
     {photo.uploadId&&<p role="status">Aircraft photo uploaded.</p>}
     {(photo.error||errors.aircraft_photo)&&<p id="flight-aircraft-photo-error" role="alert" className="text-sm text-red-700">{photo.error??errors.aircraft_photo}</p>}
     {photo.file&&!photo.uploading&&!photo.uploadId&&validAircraftPhoto(photo.file)&&<button type="button" className="min-h-11 underline" onClick={()=>{
      setLocal(null);
      if(photo.file)void uploadPhoto(photo.file,photo.preview);
     }}>Retry upload</button>}
     {edit?.photoAvailable&&photo.file&&!photo.uploading&&<button type="button" className="min-h-11 underline" onClick={()=>{
      setLocal(null);setPhoto(emptyPhoto(state.revision));
     }}>Keep current photo</button>}
     <noscript>Enable JavaScript to upload an aircraft photo.</noscript>
    </div>
    </div>
    {input('pilot_places','Joining-pilot places','Number of available pilot places, excluding you. Enter a whole number greater than zero.','number')}
    <div className="space-y-2">
     <label htmlFor="flight-notes" className="block text-sm font-medium">{edit?'Flight purpose and comments (optional)':'Notes (optional)'}</label>
     <textarea id="flight-notes" name="notes" rows={5} defaultValue={state.values.notes??''} aria-invalid={errors.notes?true:undefined} aria-describedby={description('notes')} className={inputClass}/>
     <p id="flight-notes-help" className="text-sm text-zinc-600">{edit&&edit.acceptedCount>0?'Accepted pilots are notified when you change these details or the joining-pilot capacity. ':'Anything else joining pilots should know. '}Up to 2,000 characters.</p>{error('notes')}
    </div>
    <button type="submit" disabled={pending||blocked||photo.uploading} className="w-full rounded-lg bg-zinc-900 px-4 py-3 font-medium text-white focus-visible:outline-2 focus-visible:outline-offset-4 disabled:opacity-60">{edit?(pending?'Saving flight…':'Save changes'):recurring?(pending?'Publishing flights…':'Post flights'):pending?'Publishing flight…':duplicate?'Post flight':'Publish flight'}</button>
   </fieldset>
   <p role="status" className="text-sm empty:hidden">{pending?(edit?'Saving your flight. Please wait.':'Publishing your flight. Please wait.'):''}</p>
  </form>}
 </div>;
}
