import {createServer} from "node:http";
import {once} from "node:events";
import {createServerClient} from "@supabase/ssr";

export const accessKey="sb_publishable_access_fixture";
export const invitationQueryKey='sb_secret_invitation_query_fixture';
export const accessCanaries=["private-access-error-canary","private-access-metadata-canary","access-fixture-signature","access-fixture-refresh",invitationQueryKey,'private-invitation-authority-canary'];
export async function startAccessFixture() {
  const cases=new Map(),tokens=new Map(),calls=[],unexpected=[];
  let sequence=0;
  const invitations={rows:[{id:'30000000-0000-4000-8000-000000000001',version:2,recipient_email:'person+tag@example.invalid',status:'revoked',created_at:'2026-01-01T00:00:00Z',updated_at:'2026-01-02T00:00:00Z',auth_user_id:'private-invitation-authority-canary',invitation_send_attempts:[{invitation_version:2,outcome:'unknown',reconciled_outcome:null}]}],failure:null};
  const profiles={rows:new Map(),writes:[],failure:null};
  const photos={objects:new Map(),reads:[],failure:null};
  const directory={rows:[],failure:null};
  const applications={rows:[],failure:null};
  const encode=value=>Buffer.from(JSON.stringify(value)).toString("base64url");
  const user=id=>({id,aud:"authenticated",role:"authenticated",email:"fictional@example.invalid",
    app_metadata:{},user_metadata:{role:"admin",canary:accessCanaries[1]},created_at:"2026-01-01T00:00:00Z"});
  const session=(entry,expired=false)=>{
    const token=`${encode({alg:"HS256",typ:"JWT"})}.${encode({sub:entry.id,exp:expired?1000000000:4102444800})}.${accessCanaries[2]}`;
    tokens.set(token,entry);
    return {access_token:token,refresh_token:`${accessCanaries[3]}-${entry.label}`,token_type:"bearer",
      expires_in:expired?-60:3600,expires_at:expired?1000000000:4102444800,user:user(entry.cookieId??entry.id)};
  };
  function failure(mode,req,res) {
    if(mode==="socket") {req.socket.destroy();return true;}
    if(mode==="hang") return true;
    if(mode==="body") {res.writeHead(200);res.write("[");return true;}
    if(mode==="malformed") {res.end(accessCanaries[0]);return true;}
    if(["unknown","rejected","rate","down","denied"].includes(mode)) {
      res.writeHead(mode==="rate"?429:mode==="down"?503:mode==="denied"?403:400);
      res.end(JSON.stringify({code:mode==="rejected"?"bad_jwt":"unexpected_failure",message:accessCanaries[0]}));return true;
    }
    return false;
  }
  const server=createServer(async(req,res)=>{
    const url=new URL(req.url,"http://fixture.invalid");let body="";
    for await(const chunk of req)body+=chunk;
    res.setHeader("content-type","application/json");res.setHeader("x-supabase-api-version","2024-01-01");
    if(url.pathname==="/auth/v1/token" && url.searchParams.get("grant_type")==="password") {
      const label=JSON.parse(body).email.split("@")[0];const entry=cases.get(label);
      res.end(JSON.stringify(session(entry,entry.expired)));return;
    }
    const token=req.headers.authorization?.replace(/^Bearer /i,"");
    let entry=tokens.get(token);
    if(url.pathname==="/auth/v1/token" && url.searchParams.get("grant_type")==="refresh_token") {
      entry=cases.get(JSON.parse(body).refresh_token.replace(`${accessCanaries[3]}-`,""));
      calls.push({service:"refresh",subject:entry?.id,method:req.method});
      if(failure(entry?.auth,req,res))return;
      res.end(JSON.stringify(session(entry)));return;
    }
    if(url.pathname==="/auth/v1/user") {
      calls.push({service:"auth",subject:entry?.id,method:req.method});
      if(!entry){failure("rejected",req,res);return;}
      if(failure(entry.auth,req,res))return;
      res.end(JSON.stringify(entry.auth==="invalid"?{}:user(entry.verifiedId??entry.id)));return;
    }
    if(url.pathname==='/rest/v1/invitations'){
      calls.push({service:'invitations',method:req.method,select:url.searchParams.get('select')});
      if(token!==invitationQueryKey){failure('denied',req,res);return;}
      if(failure(invitations.failure,req,res))return;
      res.end(JSON.stringify(invitations.rows));return;
    }
    if(url.pathname==="/rest/v1/memberships") {
      calls.push({service:"membership",subject:entry?.id,method:req.method,
        filter:url.searchParams.get("user_id"),select:url.searchParams.get("select")});
      if(!entry){failure("denied",req,res);return;}
      if(failure(entry.membership,req,res))return;
      const row={user_id:entry.rowId??entry.id,role:entry.role,status:entry.status};
      let data=entry.membership==="absent"||url.searchParams.get("user_id")!==`eq.${entry.id}`?[]:[row];
      if(entry.membership==="duplicate")data=[row,row];
      if(entry.membership==="invalid")data={unexpected:true};
      if(entry.membership==="null")data=null;
      if(entry.membership==="null-row")data=[null];
      res.end(JSON.stringify(data));return;
    }
    if(req.method==='GET'&&url.pathname==='/rest/v1/pilot_applications'&&url.searchParams.get('select')==='status,information_request'){
      if(!entry){failure('denied',req,res);return;}
      if(failure(entry.applicationFailure,req,res))return;
      res.end(JSON.stringify(entry.membership==='absent'&&entry.application?[entry.application]:[]));return;
    }
    if(req.method==='POST'&&['/rest/v1/rpc/admin_list_pilot_applications','/rest/v1/rpc/admin_get_pilot_application'].includes(url.pathname)){
      const payload=JSON.parse(body),list=url.pathname.endsWith('admin_list_pilot_applications');
      calls.push({service:'application-review',subject:entry?.id,method:req.method,list});
      if(!entry||entry.role!=='admin'||entry.status!=='active'){failure('denied',req,res);return;}
      if(failure(applications.failure,req,res))return;
      if(list){
        const rows=applications.rows.filter(row=>row.status===payload.p_status&&(!payload.p_after_user_id||row.userId>payload.p_after_user_id));
        res.end(JSON.stringify(rows.map(({userId,email,status,submittedAt})=>({userId,email,status,submittedAt}))));
      }else{
        res.end(JSON.stringify(applications.rows.find(row=>row.userId===payload.p_user_id)??null));
      }
      return;
    }
    if(req.method==='POST'&&url.pathname==='/rest/v1/rpc/get_own_ppl_certificate_number'){
      if(!entry||entry.status!=='active'){failure('denied',req,res);return;}
      if(failure(profiles.failure,req,res))return;
      res.end(JSON.stringify(profiles.rows.get(entry.id)?.ppl_certificate_number??null));return;
    }
    if(req.method==='POST'&&url.pathname==='/rest/v1/rpc/get_network_profile'){
      const payload=JSON.parse(body);
      calls.push({service:'network-profile',subject:entry?.id,method:req.method,payload});
      if(!entry||entry.status!=='active'){failure('denied',req,res);return;}
      if(failure(directory.failure,req,res))return;
      res.end(JSON.stringify(directory.rows.filter(row=>row.user_id===payload.p_user_id)));return;
    }
    if(req.method==='POST'&&url.pathname==='/rest/v1/rpc/list_directory_profiles'){
      calls.push({service:'directory',subject:entry?.id,method:req.method,payload:JSON.parse(body)});
      if(!entry||entry.status!=='active'){failure('denied',req,res);return;}
      if(failure(directory.failure,req,res))return;
      res.end(JSON.stringify(directory.rows));return;
    }
    if(req.method==='POST'&&url.pathname==='/rest/v1/rpc/claim_invitation_confirmation_transport'){res.setHeader('content-type','application/json');res.end(JSON.stringify({code:'denied'}));return;}
    if(url.pathname.startsWith('/storage/v1/object/profile-photos/')){
      const key=url.pathname.split('/profile-photos/')[1];photos.reads.push({subject:entry?.id,key});
      if(!entry||entry.status!=='active'||![...profiles.rows.values()].some(row=>row.photo_storage_path===key)){failure('denied',req,res);return;}
      if(failure(photos.failure,req,res))return;
      const image=photos.objects.get(key);if(!image){res.writeHead(404).end('{}');return;}
      res.setHeader('content-type','image/webp');res.end(image);return;
    }
    if(url.pathname==='/rest/v1/profiles'){
      const payload=body?JSON.parse(body):null;
      calls.push({service:'profiles',subject:entry?.id,method:req.method,filter:url.searchParams.get('user_id'),select:url.searchParams.get('select'),payload});
      if(!entry||entry.status!=='active'){failure('denied',req,res);return;}
      if(failure(profiles.failure,req,res))return;
      if(req.method==='GET'){
        const selected=(url.searchParams.get('select')??'').split(',');
        const target=url.searchParams.get('user_id')?.slice(3);
        const row=target===entry.id||selected.includes('photo_storage_path')&&selected.length===2?profiles.rows.get(target):undefined;
        res.end(JSON.stringify(row?[Object.fromEntries(selected.map(key=>[key,row[key]]))]:[]));return;
      }
      if(req.method==='POST'&&profiles.rows.has(entry.id)){res.writeHead(409).end(JSON.stringify({code:'23505',message:accessCanaries[0]}));return;}
      if(req.method==='PATCH'&&(url.searchParams.get('user_id')!==`eq.${entry.id}`||!profiles.rows.has(entry.id))){res.end('[]');return;}
      if(!['POST','PATCH'].includes(req.method)){unexpected.push({method:req.method,path:url.pathname});res.writeHead(418).end('{}');return;}
      profiles.rows.set(entry.id,{...profiles.rows.get(entry.id),...payload,user_id:entry.id});
      profiles.writes.push({subject:entry.id,method:req.method,payload});
      res.end(JSON.stringify([{user_id:entry.id}]));return;
    }
    unexpected.push({method:req.method,path:url.pathname});res.writeHead(418).end("{}");
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const origin=`http://127.0.0.1:${server.address().port}`;
  return {origin,calls,unexpected,cases,invitations,profiles,photos,directory,applications,async seed(label,options={}) {
    const id=`aaaaaaaa-aaaa-4aaa-8aaa-${String(++sequence).padStart(12,"0")}`;
    const entry={label,id,role:"member",status:"active",...options};cases.set(label,entry);
    const jar=new Map();
    const client=createServerClient(origin,accessKey,{cookies:{getAll:()=>[],setAll:updates=>{
      for(const cookie of updates)if(cookie.options.maxAge!==0)jar.set(cookie.name,cookie.value);
    }}});
    const {error}=await client.auth.signInWithPassword({email:`${label}@example.invalid`,password:"fictional"});
    if(error)throw new Error("Fixture seed failed");
    return {jar,entry};
  },async close(){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}};
}
