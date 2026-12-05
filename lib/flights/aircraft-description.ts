/** Standardize the layout of supplied year-first details without inferring missing fields. */
export function formatAircraftDescription(description:string):string{
 const compact=description.trim().replace(/\s+/g,' ');
 const yearFirst=/^([12]\d{3})(?: [-–—] | )(.+)$/.exec(compact);
 if(!yearFirst)return description;
 const [,year,details]=yearFirst;
 return `${year} ${details.replace(/ [-–—] /,' ')}`;
}
