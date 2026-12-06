const day=86_400_000;
const minimum=Date.parse('0001-01-01T00:00:00Z');
const maximum=Date.parse('9999-12-31T00:00:00Z');
const fromDate=(value:string)=>new Date(value+'T00:00:00Z');
const toDate=(date:Date)=>date.toISOString().slice(0,10);
const daysInMonth=(date:Date)=>{
 const end=new Date(date);
 end.setUTCMonth(date.getUTCMonth()+1,0);
 return end.getUTCDate();
};

/** Treat the date as a calendar label. UTC arithmetic keeps device offsets out of the grid. */
export function calendarWeeks(value:string):(string|null)[][]{
 const first=fromDate(value.slice(0,7)+'-01');
 const offset=first.getUTCDay(),length=daysInMonth(first);
 return Array.from({length:Math.ceil((offset+length)/7)},(_,week)=>
  Array.from({length:7},(_,weekday)=>{
   const number=week*7+weekday-offset+1;
   return number<1||number>length?null:`${value.slice(0,7)}-${String(number).padStart(2,'0')}`;
  }));
}

export function shiftCalendarMonth(value:string,amount:number):string{
 const date=fromDate(value);
 const desiredDay=date.getUTCDate();
 date.setUTCMonth(date.getUTCMonth()+amount,1);
 if(date.getUTCFullYear()<1||date.getUTCFullYear()>9999)return value;
 date.setUTCDate(Math.min(desiredDay,daysInMonth(date)));
 return toDate(date);
}

export function calendarKeyDate(value:string,key:string,shift:boolean):string|null{
 if(key==='PageUp'||key==='PageDown')return shiftCalendarMonth(value,(key==='PageUp'?-1:1)*(shift?12:1));
 const current=fromDate(value),weekday=current.getUTCDay();
 const offsets:Record<string,number>={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7,Home:-weekday,End:6-weekday};
 if(!Object.hasOwn(offsets,key))return null;
 return toDate(new Date(Math.min(maximum,Math.max(minimum,current.getTime()+offsets[key]*day))));
}
