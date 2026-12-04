import type {Database} from '../supabase/database.types';
import {normalizeAirportIdentifier} from '../validation/airport.ts';

export type ProfileFields = Pick<Database['public']['Tables']['profiles']['Insert'],
  'display_name'|'home_airport'|'pilot_designation'|'certificates'|'ratings'|'aircraft_access'|'flying_interests'|'bio'> & {
  pilot_designation:'licensed';certificates:string[];ratings:string[];aircraft_access:string|null;flying_interests:string|null;bio:string|null;
};
export type ProfileFormFields = ProfileFields & {ppl_certificate_number:string|null};
export type ProfileField = keyof ProfileFormFields;
export type ProfileFieldErrors = Partial<Record<ProfileField,string>>;
type InvalidProfile = {ok:false;fieldErrors:ProfileFieldErrors;message:string};
export type ProfileValidation = {ok:true;value:ProfileFields & {ppl_certificate_number:string}}|InvalidProfile;
const fields:readonly (keyof ProfileFields)[]=['display_name','home_airport','pilot_designation','certificates','ratings','aircraft_access','flying_interests','bio'];
const message='Check the highlighted profile fields.';
const validText=(value:unknown):value is string=>typeof value==='string'&&value.isWellFormed()&&!value.includes('\u0000');
const length=(value:string)=>[...value].length;

const unsupportedMessage='The profile contains unsupported fields.';
const unsupportedProfile=():InvalidProfile=>({ok:false,fieldErrors:{},message:unsupportedMessage});

export function validateProfileDetails(raw:unknown):{ok:true;value:ProfileFields}|InvalidProfile {
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(key=>!fields.includes(key as keyof ProfileFields))) {
    return unsupportedProfile();
  }
  const input=raw as Record<string,unknown>,fieldErrors:ProfileFieldErrors={};
  const name=validText(input.display_name)?input.display_name.trim():'';
  if(!name||length(name)>80)fieldErrors.display_name='Enter a display name of 1–80 characters.';
  const airport=normalizeAirportIdentifier(input.home_airport);
  if(!airport)fieldErrors.home_airport='Enter a home airport identifier of 2–8 letters or numbers.';
  const designation=input.pilot_designation;
  if(designation!=='licensed')fieldErrors.pilot_designation='Confirm that you are a licensed pilot to create or update your profile.';

  function labels(field:'certificates'|'ratings'):string[] {
    const raw=input[field];
    // Native forms use one label per line; array callers retain the same rules.
    const values=raw===undefined?[]:typeof raw==='string'?(raw.trim()?raw.split(/\r\n|\r|\n/):[]):raw;
    if(!Array.isArray(values)||values.length>20) {
      fieldErrors[field]='Enter at most 20 labels, each 1–80 characters.';return [];
    }
    const normalized:string[]=[];
    for(const entry of values) {
      if(!validText(entry)||!entry.trim()||length(entry.trim())>80) {
        fieldErrors[field]='Enter at most 20 labels, each 1–80 characters.';return [];
      }
      normalized.push(entry.trim());
    }
    return normalized;
  }
  function optional(field:'aircraft_access'|'flying_interests'|'bio',limit:number):string|null {
    const value=input[field];
    if(value===undefined||value===null)return null;
    if(!validText(value)||length(value.trim())>limit) {
      fieldErrors[field]=`Use at most ${limit.toLocaleString('en-US')} characters.`;return null;
    }
    return value.trim()||null;
  }
  const certificates=labels('certificates'),ratings=labels('ratings');
  const aircraft_access=optional('aircraft_access',500),flying_interests=optional('flying_interests',500),bio=optional('bio',2000);
  if(Object.keys(fieldErrors).length||!airport)return {ok:false,fieldErrors,message};
  return {ok:true,value:{display_name:name,home_airport:airport,pilot_designation:designation as ProfileFields['pilot_designation'],certificates,ratings,aircraft_access,flying_interests,bio}};
}

/** Browser feedback and server saves both require the private profile field. */
export function validateProfile(raw:unknown):ProfileValidation {
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return unsupportedProfile();
  const {ppl_certificate_number:submitted,...details}=raw as Record<string,unknown>;
  const result=validateProfileDetails(details);
  if(!result.ok&&result.message===unsupportedMessage)return result;

  const number=validText(submitted)?submitted.trim():'';
  const fieldErrors=result.ok?{}:result.fieldErrors;
  if(!number)fieldErrors.ppl_certificate_number='Enter your PPL Certificate Number.';
  else if(length(number)>80||/[\r\n]/.test(number))fieldErrors.ppl_certificate_number='Enter your PPL Certificate Number on one line, using at most 80 characters.';
  if(!result.ok||fieldErrors.ppl_certificate_number)return {ok:false,fieldErrors,message};
  return {ok:true,value:{...result.value,ppl_certificate_number:number}};
}
