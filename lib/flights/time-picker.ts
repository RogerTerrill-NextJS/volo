type TimeInput=Pick<HTMLInputElement,'focus'|'disabled'|'readOnly'>&Partial<Pick<HTMLInputElement,'showPicker'>>;

export function openDepartureTimePicker(input:TimeInput|null){
 if(!input||input.disabled||input.readOnly)return;
 // Some browsers expose showPicker without implementing it for time inputs.
 // Focus first so native text or touch entry stays available in that case.
 input.focus();
 try{input.showPicker?.();}
 catch(error){if(!(error instanceof DOMException))throw error;}
}
