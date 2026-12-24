'use client';
import {useActionState,useState} from 'react';
import {savePilotReview} from './actions';

const choices={
 under_review:'Start review',
 additional_information_required:'Request more information',
 approved:'Approve membership',
 declined:'Decline application',
} as const;
const control='w-full min-w-0 rounded-lg border border-zinc-300 bg-transparent px-3 py-2';
const button='min-h-11 rounded-lg bg-zinc-900 px-4 py-2 font-medium text-white disabled:opacity-60';

export default function ReviewForm({userId,revision,decision}:{
 userId:string;revision:number;decision:keyof typeof choices;
}){
 const [error,action,pending]=useActionState(savePilotReview,'','/admin/applications/'+userId);
 const [fields,setFields]=useState({information_request:'',verification_reference:'',verification_date:'',verification_outcome:'',internal_note:''});
 function field(name:keyof typeof fields){
  return {name,value:fields[name],onChange:(event:React.ChangeEvent<HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement>)=>{
   const value=event.currentTarget.value;
   setFields(previous=>({...previous,[name]:value}));
  }};
 }
 const starting=decision==='under_review',approving=decision==='approved',declining=decision==='declined';
 const form=<form action={action} aria-busy={pending} className="space-y-4">
  <fieldset disabled={pending} className="min-w-0 space-y-4">
   <legend className="sr-only">{choices[decision]}</legend>
   <input type="hidden" name="target_id" value={userId}/>
   <input type="hidden" name="revision" value={revision}/>
   <input type="hidden" name="decision" value={decision}/>
   {!starting&&<>
    {decision==='additional_information_required'&&<label className="block space-y-2">
     <span>Message to the applicant</span>
     <textarea {...field('information_request')} required maxLength={1000} rows={3} className={control}/>
    </label>}
    <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2">
     <legend className="mb-2 font-medium">Credential verification {approving?'(required)':'(optional)'}</legend>
     <label className="min-w-0 space-y-2 sm:col-span-2">
      <span>Verification source or reference</span>
      <input {...field('verification_reference')} required={approving} maxLength={300} placeholder="FAA Airmen Inquiry" className={control}/>
     </label>
     <label className="min-w-0 space-y-2">
      <span>Date checked</span>
      <input {...field('verification_date')} type="date" required={approving} className={control}/>
     </label>
     {approving?<p className="self-end text-sm">Approval records a credential match.</p>:
      <label className="min-w-0 space-y-2">
       <span>Outcome</span>
       <select {...field('verification_outcome')} className={control}>
        <option value="">Select an outcome</option>
        <option value="matched">Matched</option>
        <option value="inconclusive">Inconclusive or no result</option>
        <option value="mismatch">Information did not match</option>
       </select>
      </label>}
     {approving&&<input type="hidden" name="verification_outcome" value="matched"/>}
    </fieldset>
    <label className="block space-y-2">
     <span>Internal note (optional)</span>
     <textarea {...field('internal_note')} maxLength={2000} rows={3} className={control}/>
    </label>
    {(approving||declining)&&<label className="flex min-h-11 items-start gap-2">
     <input type="checkbox" name="confirmed" value="yes" required className="mt-1 h-5 w-5 shrink-0"/>
     <span>{approving?'I verified the submitted credentials and approve member access.':'I confirm this application should be declined.'}</span>
    </label>}
   </>}
   <button type="submit" className={button}>{pending?'Saving…':choices[decision]}</button>
  </fieldset>
  {error&&<p role="alert" className="rounded-lg border border-zinc-300 p-3 text-sm">{error}</p>}
 </form>;
 if(starting)return form;
 return <details className="rounded-lg border border-zinc-200 p-4" open={error?true:undefined}>
  <summary className="cursor-pointer font-medium">{choices[decision]}</summary>
  <div className="mt-4">{form}</div>
 </details>;
}
