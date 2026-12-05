'use client';
import Image from 'next/image';
import {useState} from 'react';

export default function AircraftPhoto({src,alt,className}:{src:string;alt:string;className:string}){
 const [failedSource,setFailedSource]=useState<string|null>(null);
 if(failedSource===src)return null;
 // Cookie-authenticated photos use the original URL instead of the image optimizer.
 return <Image src={src} alt={alt} width={512} height={512} unoptimized
  className={className} onError={()=>setFailedSource(src)}/>;
}
