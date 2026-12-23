import {credentialLabels} from '../profiles/credentials.ts';
import {normalizeAirportIdentifier} from '../validation/airport.ts';

type Policy={url:string;version:string};
export type RegistrationPolicies={terms:Policy;privacy:Policy};
export type RegistrationDetails={
 firstName:string;middleName:string;lastName:string;certificate:string;certificateNumber:string;ratings:string[];homeAirport:string;
};
export type RegistrationInput={revision:number;username:string;details:RegistrationDetails};

export function readRegistrationPolicies(raw:string|undefined):RegistrationPolicies|null{
 if(!raw||raw.length>4096)return null;
 try{
  const value=JSON.parse(raw) as {terms?:Policy;privacy?:Policy};
  function policy(input:Policy|undefined){
   if(typeof input?.url!=='string'||typeof input.version!=='string'||!/^[A-Za-z0-9._-]{1,64}$/.test(input.version))return null;
   const url=new URL(input.url);
   if(url.protocol!=='https:'||url.username||url.password)return null;
   return {url:url.href,version:input.version};
  }
  const terms=policy(value.terms),privacy=policy(value.privacy);
  return terms&&privacy?{terms,privacy}:null;
 }catch{return null;}
}

const formFields=['revision','first_name','middle_name','last_name','username','certificate','certificate_number','ratings',
 'home_airport','accepted_terms','terms_version','accepted_privacy','privacy_version'];
export type RegistrationErrors=Partial<Record<'first_name'|'middle_name'|'last_name'|'username'|'certificate'|'certificate_number'|'ratings'|'home_airport'|'policies',string>>;
function boundedText(value:string,max:number){
 const characters=[...value];
 return value.isWellFormed()&&characters.length<=max&&characters.every(character=>{
  const code=character.charCodeAt(0);
  return code>=32&&code!==127;
 });
}
type Parsed={ok:true;value:RegistrationInput}|{ok:false;errors:RegistrationErrors;stale?:boolean};

export function parsePilotRegistration(form:Record<string,string>,policies:RegistrationPolicies):Parsed{
 if(Object.keys(form).some(field=>!formFields.includes(field))||!/^(0|[1-9]\d{0,15})$/.test(form.revision??'')||!Number.isSafeInteger(Number(form.revision)))return {ok:false,errors:{}};
 if(form.terms_version!==policies.terms.version||form.privacy_version!==policies.privacy.version)return {ok:false,errors:{},stale:true};
 const firstName=form.first_name?.trim()??'',middleName=form.middle_name?.trim()??'',lastName=form.last_name?.trim()??'',
   username=(form.username?.trim()??'').toLowerCase(),certificate=form.certificate??'',certificateNumber=form.certificate_number?.trim()??'',
   ratings=form.ratings?form.ratings.split('\n'):[],homeAirport=normalizeAirportIdentifier(form.home_airport??'');
 const errors:RegistrationErrors={};
 if(!firstName||!boundedText(firstName,120))errors.first_name='Enter your first name using up to 120 characters.';
 if(!boundedText(middleName,120))errors.middle_name='Use up to 120 characters for your middle name.';
 if(!lastName||!boundedText(lastName,120))errors.last_name='Enter your last name using up to 120 characters.';
 if(!/^[a-z0-9_]{3,24}$/.test(username))errors.username='Use 3 to 24 letters, numbers or underscores.';
 if(!credentialLabels.certificates.includes(certificate))errors.certificate='Choose your pilot certificate type.';
 if(!certificateNumber||!boundedText(certificateNumber,120))errors.certificate_number='Enter your pilot certificate number.';
 if(new Set(ratings).size!==ratings.length||ratings.some(rating=>!credentialLabels.ratings.includes(rating)))errors.ratings='Choose from the available pilot ratings.';
 if(!homeAirport)errors.home_airport='Enter a valid airport identifier.';
 if(form.accepted_terms!=='yes'||form.accepted_privacy!=='yes')errors.policies='Acknowledge both policies to submit your application.';
 if(Object.keys(errors).length||!homeAirport)return {ok:false,errors};
 const orderedRatings=credentialLabels.ratings.filter(rating=>ratings.includes(rating));
 return {ok:true,value:{revision:Number(form.revision),username,details:{firstName,middleName,lastName,certificate,certificateNumber,ratings:orderedRatings,homeAirport}}};
}
