'use client';

import {useEffect} from 'react';
import {useRouter} from 'next/navigation';
import {createBrowserSupabaseClient} from '../../../../lib/supabase/client';

export default function LiveAvailability({viewerId}:{viewerId:string}){
 const router=useRouter();
 useEffect(()=>{
  const client=createBrowserSupabaseClient();
  let closed=false;
  let timer:ReturnType<typeof setTimeout>|undefined;
  function refresh(){
   if(closed||document.visibilityState!=='visible'||timer!==undefined)return;
   timer=setTimeout(()=>{
    timer=undefined;
    if(!closed&&document.visibilityState==='visible')router.refresh();
   },150);
  }
  // The socket is an invalidation signal. The server rechecks current access
  // and reads the persisted aggregate on every refresh.
  const channel=client.channel(`flight-board:member:${viewerId}`,{config:{private:true}})
   .on('broadcast',{event:'availability'},refresh)
   .subscribe(status=>{if(status==='SUBSCRIBED')refresh();});
  const {data:{subscription}}=client.auth.onAuthStateChange((event,session)=>{
   if(event==='SIGNED_OUT'||session&&session.user.id!==viewerId){
    void client.removeChannel(channel);
    refresh();
   }else if(event==='TOKEN_REFRESHED')refresh();
  });
  // Catch up after missed signals or a socket outage. Hidden tabs stay idle.
  const fallback=setInterval(refresh,60000);
  document.addEventListener('visibilitychange',refresh);
  window.addEventListener('online',refresh);
  window.addEventListener('pageshow',refresh);
  return ()=>{
   closed=true;
   clearTimeout(timer);
   clearInterval(fallback);
   subscription.unsubscribe();
   document.removeEventListener('visibilitychange',refresh);
   window.removeEventListener('online',refresh);
   window.removeEventListener('pageshow',refresh);
   void client.removeChannel(channel);
  };
 },[router,viewerId]);
 return null;
}
