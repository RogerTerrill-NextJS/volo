import assert from 'node:assert/strict';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {startLocalAuthStack,cleanupOwnedStack,evidenceDirectory,reservePort} from '../tests/helpers/local-auth-stack.mjs';
import {signInSession,signInOwnedInvitationSession,invalidSession,emptySession} from '../tests/helpers/real-auth-session.mjs';
import {startRealAuthApp} from '../tests/helpers/real-auth-app.mjs';
import {verifyFlightRls} from '../tests/helpers/flight-rls-cases.mjs';
import {verifyFlightCreation} from '../tests/helpers/flight-create-cases.mjs';
import {verifyFlightInterest} from '../tests/helpers/flight-interest-cases.mjs';
import {verifyFlightModeration} from '../tests/helpers/flight-moderation-cases.mjs';
import {verifyReportIntake} from '../tests/helpers/report-intake-cases.mjs';
import {verifyDatabaseRecovery} from '../tests/helpers/database-recovery-cases.mjs';
import {verifyFlightOutcomes} from '../tests/helpers/flight-outcome-cases.mjs';
import {verifyAccountDeletion} from '../tests/helpers/account-deletion-cases.mjs';
import {verifyMemberAdmin} from '../tests/helpers/member-admin-cases.mjs';

const root=path.resolve(import.meta.dirname,'..');
const summary={commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),versions:{node:process.version,next:'16.3.8',supabaseCli:'2.119.0'},scenarios:[],limitations:['Local fixture headers do not prove Netlify CDN storage behavior (VOLO-120).','Hosted authenticated writes and browser history are not exercised.','Provider/setup expiry and invitation age use backdated owned timestamps, not a 30-minute wall-clock wait.']};
const cancellation=new AbortController();const interrupt=()=>{process.exitCode=130;cancellation.abort();};process.on('SIGINT',interrupt);process.on('SIGTERM',interrupt);
let stack,app,setupStage='stack',diagnosticStage='scenario',prepareScenario=async()=>{};const sessions=[],invitationPasswords=new Set();
const check=(condition,message)=>assert.ok(condition,message);
async function scenario(name,run){try{await prepareScenario();const evidence=await run();summary.scenarios.push({name,status:'passed',...(evidence?{evidence}:{})});console.log(`PASS ${name}`);}catch(error){
  const evidence=error.code==='ERR_ASSERTION'?error.message.split('\n')[0]:`Service/transport failure (${diagnosticStage}; ${error.operation??'unknown'}; ${Number.isInteger(error.httpStatus)?error.httpStatus:'no-status'})`;
  summary.scenarios.push({name,status:'failed',evidence});
  // The same sanitized evidence is already saved in the downloadable summary.
  console.error(`FAIL ${name}: ${evidence}`);
  throw new Error(`Integration scenario failed: ${name}`);
}}
function privatePolicy(response){
  check(/no-store/.test(response.headers.get('cache-control')??''),'browser no-store');
  for(const field of ['cdn-cache-control','netlify-cdn-cache-control'])check(response.headers.get(field)==='no-store','CDN no-store');
}
function assertClean(text){stack.assertNoCredentialLeaks(text);for(const session of sessions)session.assertNoCredentialLeaks(text);for(const password of invitationPasswords)check(!text.includes(password),'invitation password must not leak');}
try{
  if(process.argv.includes('--cleanup')){
    const targets=[cleanupOwnedStack(root)];
    if(process.argv.includes('--recovery'))targets.push(cleanupOwnedStack(root,{stateFile:path.join(evidenceDirectory(root),'recovery-owned-target.json')}));
    const cleanup=await Promise.allSettled(targets);if(cleanup.some(result=>result.status==='rejected'))throw Error('Owned integration cleanup failed');
  }else{
    const applicationOrigin=`http://127.0.0.1:${await reservePort()}`;
    stack=await startLocalAuthStack({repositoryRoot:root,signal:cancellation.signal,applicationOrigin});
    if(process.argv.includes('--recovery')){
      setupStage='database-recovery';await verifyDatabaseRecovery({source:stack,repositoryRoot:root,signal:cancellation.signal,scenario});
    }else if(process.argv.includes('--flight-outcomes')){
      setupStage='fixture';app=await startRealAuthApp({repositoryRoot:root,stack,signal:cancellation.signal,applicationOrigin,memberAdmin:true,flights:true});
      setupStage='flight-outcomes';await verifyFlightOutcomes({stack,app,scenario});
    }else if(process.argv.includes('--account-deletion')){
      setupStage='fixture';app=await startRealAuthApp({repositoryRoot:root,stack,signal:cancellation.signal,applicationOrigin,memberAdmin:true,flights:true,photos:true});
      setupStage='account-deletion';await verifyAccountDeletion({stack,app,scenario});
    }else if(process.argv.includes('--member-admin')){
      setupStage='fixture';app=await startRealAuthApp({repositoryRoot:root,stack,signal:cancellation.signal,applicationOrigin,memberAdmin:true,flights:true});
      setupStage='member-admin';await verifyMemberAdmin({stack,app,scenario});
      setupStage='flight-moderation';await verifyFlightModeration({stack,app,scenario});
      setupStage='report-intake';await verifyReportIntake({stack,app,scenario});
      setupStage='flight-outcomes';await verifyFlightOutcomes({stack,app,scenario});
    }else if(process.argv.includes('--flight-interest')){
      setupStage='fixture';app=await startRealAuthApp({repositoryRoot:root,stack,signal:cancellation.signal,applicationOrigin,interest:true,flights:true});
      setupStage='flight-interest';await verifyFlightInterest({stack,app,scenario});
    }else if(process.argv.includes('--flight-create')||process.argv.includes('--flight-feed')){
      setupStage='fixture';app=await startRealAuthApp({repositoryRoot:root,stack,signal:cancellation.signal,applicationOrigin,flights:true});
      setupStage='flight-create';await verifyFlightCreation({stack,app,scenario,feedOnly:process.argv.includes('--flight-feed')});
    }else{
    setupStage='flight-rls';await verifyFlightRls({stack,scenario});
    if(!process.argv.includes('--flight-rls')){
    await scenario('invitation_only_admission_configuration',async()=>{
      const result=await stack.probePublicAdmission();
      check(result.settings.signupDisabled===true,'global public signup disabled');
      check(result.settings.providers.email===true,'email/password authentication enabled');
      check(result.settings.providers.phone===false&&result.settings.providers.anonymous_users===false,'phone and anonymous providers disabled');
      for(const [name,enabled] of Object.entries(result.settings.providers))if(name!=='email')check(enabled===false,'unused provider disabled');
      for(const outcome of [result.email,result.anonymous,result.oauth]){
        check(outcome.status>=400&&outcome.status<500,'direct admission request rejected');
        check(!outcome.hasIdentity&&!outcome.hasSession,'no public identity/session issued');
      }
      check(result.email.code==='signup_disabled','email signup rejected by admission policy');
      return 'Owned real Auth settings plus direct public email/anonymous/OAuth requests; no identity or session issued.';
    });
    setupStage='fixture';app=await startRealAuthApp({repositoryRoot:root,stack,signal:cancellation.signal,applicationOrigin,flights:true,interest:true});
    setupStage='flight-create';await verifyFlightCreation({stack,app,scenario});
    setupStage='flight-interest';await verifyFlightInterest({stack,app,scenario});
    setupStage='accounts';const accounts={},users={};
    const fresh=async label=>{const session=await signInSession(stack,accounts[label]);sessions.push(session);return session;};
    const audit=async(response,subject)=>{
      const body=await response.clone().text(),headers=new Headers(response.headers);headers.delete('set-cookie');assertClean(body);assertClean(JSON.stringify([...headers]));
      for(const label of ['A','B','admin','disabled','absent'])if(users[label]&&accounts[label].id!==subject){check(!body.includes(accounts[label].id),'foreign subject in body');users[label].assertNoCredentialLeaks(response.headers.getSetCookie().join('\n'));}
      return response;
    };
    const expected=options=>{try{return options.expectedUserId??options.session?.userId;}catch{return undefined;}};
    const read=async(route,options={})=>{const subject=expected(options);return audit(await app.request(route,options),subject);};
    const mutate=async(transport,options={})=>{const subject=expected(options);return audit(await app.mutate(transport,options),subject);};
    const deny=async(transport,session,options={})=>{
      const before=app.effects().length,diagnosticStart=app.diagnostics().length,response=await mutate(transport,{session,...options}),body=await response.text();
      check(app.effects().length===before,'rejected mutation effect');check(!body.includes('"saved":true'),'rejected mutation success payload');
      if(transport==='json')check([401,403].includes(response.status),'JSON denial status');
      else {
        const originRejected=Object.hasOwn(options,'origin')&&options.origin!==app.origin;
        if(originRejected&&options.origin!==null&&response.status===500)check(/Invalid Server Actions request/.test(app.diagnostics().slice(diagnosticStart)),'framework CSRF rejection');
        else if(transport==='native'&&response.status===307)check(new URL(response.headers.get('location'),app.origin).pathname==='/login','native authentication redirect');
        else {check(response.status===200,'Action denial transport');const normalized=body.replaceAll('&quot;','\"');check(/\"code\":\"(?:unauthenticated|forbidden)\"/.test(normalized),'semantic Action denial');}
      }
      return response;
    };
    const success=async(transport,session,options={})=>{
      const before=app.effects().length,response=await mutate(transport,{session,...options});privatePolicy(response);
      check(response.status===200,'successful mutation status');check(app.effects().length===before+1,'exactly one effect');check(app.effects().at(-1).userId===session.userId,'effect subject');
      const body=await response.text();if(transport!=='native')check(body.includes('"saved":true'),'successful effect payload');return response;
    };
    const page=async(session,headers={},route='/dashboard')=>{for(let i=0;i<3;i++){
        const response=await read(route,{session,headers}),body=await response.text();
        if(response.status===307){const target=new URL(response.headers.get('location'),app.origin);check(target.origin===app.origin,'canonical origin');if(target.pathname===new URL(route,app.origin).pathname&&target.searchParams.has('_rsc')){route=target.pathname+target.search;continue;}}
        return {response,body};
      }throw new Error('RSC negotiation failed');
    };
    for(const [label,role,status] of [['A','member','active'],['B','member','active'],['admin','admin','active'],['disabled','member','disabled'],['absent',null,'active']]){
      accounts[label]=await stack.createAccount({label,role,status});users[label]=await fresh(label);
    }
    // A 120-second fixture JWT enters the SDK's 90-second refresh window after
    // only 30 seconds. Prepare once per scenario, preserving concurrent sends.
    prepareScenario=()=>users.admin.refresh();
    await scenario('native_password_login',async()=>{
      const loginPage=await read('/login');privatePolicy(loginPage);const html=await loginPage.text();
      check(/<form[^>]*action="\/auth\/login"[^>]*method="post"/.test(html),'native login form');
      check(/name="email"/.test(html)&&/name="password"/.test(html),'login fields');
      const calls=async()=>Number((await (await read('/api/login-control')).json()).calls);
      const post=async(session,body,headers={Origin:app.origin},route='/auth/login')=>read(route,{session,method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',...headers},body});
      const payload=label=>new URLSearchParams({email:accounts[label].email,password:accounts[label].password}).toString();
      const before=await calls();
      for(const [body,headers,route,status] of [
        [payload('A'),{},'/auth/login',403],
        [payload('A'),{Origin:'https://foreign.example.invalid'},'/auth/login',403],
        [payload('A'),{Origin:app.origin,'Sec-Fetch-Site':'cross-site'},'/auth/login',403],
        [payload('A')+'&email=other@example.invalid',{Origin:app.origin},'/auth/login',303],
        ['email=bad&password=x',{Origin:app.origin},'/auth/login',303],
        [payload('A'),{Origin:app.origin},'/auth/login?next=https://foreign.example.invalid',303],
        ['x'.repeat(4097),{Origin:app.origin},'/auth/login',303],
        [JSON.stringify({email:accounts.A.email,password:accounts.A.password}),{Origin:app.origin,'content-type':'application/json'},'/auth/login',303],
      ]){
        const session=emptySession(stack),response=await post(session,body,headers,route);sessions.push(session);
        privatePolicy(response);check(response.status===status,'login origin/input rejection');check(response.headers.getSetCookie().length===0&&session.cookieHeader()==='','rejected login has no session');
        if(status===303)check(response.headers.get('location')===app.origin+'/login?result=invalid_input','fixed safe input destination');
      }
      check(await calls()===before,'login policy rejects before provider');
      for(const method of ['GET','HEAD','OPTIONS']){const response=await read('/auth/login',{method});privatePolicy(response);check(response.status===405&&response.headers.get('allow')==='POST','login only supports POST');}
      invitationPasswords.add('wrong-password-canary');
      for(const input of [{email:accounts.A.email,password:'wrong-password-canary'},{email:`missing-${randomUUID()}@example.invalid`,password:'wrong-password-canary'}]){
        const session=emptySession(stack);sessions.push(session);const response=await post(session,new URLSearchParams(input).toString());privatePolicy(response);
        check(response.headers.get('location')===app.origin+'/login?result=invalid_credentials','generic invalid credentials destination');check(session.cookieHeader()==='','failed login creates no session');
      }
      for(const mode of ['outage','malformed']){
        await read('/api/login-control',{method:'POST',body:mode});const start=await calls(),session=emptySession(stack);sessions.push(session);
        try{const response=await post(session,payload('A'));privatePolicy(response);check(response.headers.get('location')===app.origin+'/login?result=unavailable','safe provider failure');check(session.cookieHeader()==='','outage/malformed login issues no session');check(await calls()===start+1,'no automatic password retry');}
        finally{await read('/api/login-control',{method:'POST',body:'off'});}
      }
      for(const label of ['A','admin','disabled','absent']){
        const session=emptySession(stack);sessions.push(session);const response=await post(session,payload(label));privatePolicy(response);
        check(response.status===303&&response.headers.get('location')===app.origin+'/dashboard','fixed full-document login destination');
        check(response.headers.getSetCookie().some(v=>v.includes('auth-token'))&&session.userId===accounts[label].id,'real login cookie belongs to caller');
        const member=await read('/api/subject',{session});check(member.status===(['disabled','absent'].includes(label)?403:200),'fresh current membership guard');
        const dashboard=await page(session);privatePolicy(dashboard.response);check(dashboard.body.includes(['disabled','absent'].includes(label)?'Access denied':accounts[label].id),'fresh dashboard authorizes current member');
      }
      const querySecret='login-query-secret-canary';
      for(const headers of [{},{RSC:'1'}]){const response=await read('/login?password='+querySecret+'&next=https://foreign.example.invalid',{headers});privatePolicy(response);const target=response.headers.get('location');check(response.status===303&&target&&new URL(target,app.origin).href===app.origin+'/login?result=invalid_input','canonicalize untrusted login query before HTML/RSC');check(!(await response.text()).includes(querySecret),'no query credential reflection');}
      assertClean(app.diagnostics());
      return 'Native same-origin form, real sign-in cookies and fresh member/admin access; missing/disabled memberships denied, origin/input rejects precede Auth, generic failures and no automatic outage retry.';
    });
    await scenario('native_logout',async()=>{
      const post=(session,headers={Origin:app.origin},route='/auth/logout')=>read(route,{session,method:'POST',headers,body:''});
      const calls=async()=>Number((await (await read('/api/logout-control')).json()).calls);
      const session=await fresh('A'),before=await calls(),cookies=session.cookieHeader();
      for(const [headers,route,status] of [[{},'/auth/logout',403],[{Origin:'https://foreign.example.invalid'},'/auth/logout',403],[{Origin:app.origin,'Sec-Fetch-Site':'cross-site'},'/auth/logout',403],[{Origin:app.origin},'/auth/logout?next=https://foreign.example.invalid',400]]){
        const response=await post(session,headers,route);privatePolicy(response);check(response.status===status,'logout rejects origin/query before Auth');
        check(response.headers.getSetCookie().length===0&&session.cookieHeader()===cookies,'rejected logout preserves caller cookies');
      }
      for(const method of ['GET','HEAD','OPTIONS','PUT']){const response=await read('/auth/logout',{session,method});privatePolicy(response);check(response.status===405&&response.headers.get('allow')==='POST','logout only supports POST');check(response.headers.getSetCookie().length===0,'unsupported logout cannot clear cookies');}
      check(await calls()===before,'logout rejection never contacts provider');
      const other=await fresh('A'),retained=session.clone();sessions.push(retained);
      const response=await post(session);privatePolicy(response);check(response.status===303&&response.headers.get('location')===app.origin+'/login?result=signed_out','fixed full-document logout destination');
      check(session.cookieHeader()===''&&response.headers.getSetCookie().some(value=>value.includes('auth-token')&&/Max-Age=0/i.test(value)),'logout clears response-owned session cookies');
      check(await calls()===before+1,'one logout provider request');
      check((await read('/api/subject',{session})).status===401,'fresh signed-out request denied');
      const dashboard=await page(session);check(dashboard.response.status===307&&new URL(dashboard.response.headers.get('location'),app.origin).href===app.origin+'/login?reason=authentication-required'&&!dashboard.body.includes(accounts.A.id),'reload cannot recover protected content');
      check((await retained.probeRetainedCredentials()).refresh==='rejected','current session refresh revoked');
      check((await read('/api/subject',{session:other})).status===200,'logout retains independent session');
      const again=await post(session);check(again.headers.get('location')===app.origin+'/login?result=signed_out','signed-out logout is idempotent');
      for(const label of ['disabled','absent']){const denied=await fresh(label);const result=await post(denied);check(result.headers.get('location')===app.origin+'/login?result=signed_out'&&denied.cookieHeader()==='','logout does not require active membership');}
      const outage=await fresh('A'),start=await calls();await read('/api/logout-control',{method:'POST',body:'outage'});
      try{const result=await post(outage);privatePolicy(result);check(result.headers.get('location')===app.origin+'/login?result=logout_unavailable','safe uncertain server logout feedback');check(outage.cookieHeader()===''&&(await read('/api/subject',{session:outage})).status===401,'outage still clears current browser session');check(await calls()===start+1,'logout outage does not retry');}
      finally{await read('/api/logout-control',{method:'POST',body:'off'});}
      const malformed=invalidSession(await fresh('A'),'malformed');sessions.push(malformed);const malformedResult=await post(malformed);check(malformedResult.status===303&&malformed.cookieHeader()==='','logout clears malformed session');
      const stale=emptySession(stack),base='sb-'+new URL(stack.apiUrl).hostname.split('.')[0]+'-auth-token';
      const owned=['volo-recovery',base+'.3',base+'-code-verifier.0',base+'-flows-code-verifier',base+'-flow-fixture-code-verifier.0','volo-setup','volo-confirmation'];
      const seeded=new Headers();for(const name of [...owned,'unrelated'])seeded.append('Set-Cookie',name+'=fixture-stale; Path=/');stale.applyResponse(new Response(null,{headers:seeded}));
      const cleared=await post(stale);check(cleared.status===303&&stale.cookieHeader()==='unrelated=fixture-stale','logout clears stale chunks/verifier/setup authority and preserves unrelated cookies');
      return 'Guarded native current-session sign-out, cookie clearing, fresh denial, independent-session retention, membership-independent/idempotent logout and bounded outage feedback.';
    });
    await scenario('forgotten_password_request',async()=>{
      const login=await read('/login');check((await login.text()).includes('href="/forgot-password"'),'login offers forgotten password');
      const form=await read('/forgot-password');privatePolicy(form);const html=await form.text();
      check(/<form[^>]*action="\/auth\/recovery"[^>]*method="post"/.test(html)&&/name="email"/.test(html),'accessible native recovery request form');
      const calls=async()=>Number((await (await read('/api/recovery-control')).json()).calls);
      const post=(email,headers={Origin:app.origin},route='/auth/recovery',session,extra='')=>read(route,{session,method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',...headers},body:new URLSearchParams({email}).toString()+extra});
      const before=await calls(),session=await fresh('A'),cookies=session.cookieHeader();
      for(const [headers,route,extra,status] of [[{},'/auth/recovery','',403],[{Origin:'https://foreign.invalid'},'/auth/recovery','',403],[{Origin:app.origin,'Sec-Fetch-Site':'cross-site'},'/auth/recovery','',403],[{Origin:app.origin},'/auth/recovery?next=https://foreign.invalid','',400],[{Origin:app.origin},'/auth/recovery','&email=other@example.invalid',303]]){
        const denied=await post(accounts.A.email,headers,route,session,extra);privatePolicy(denied);check(denied.status===status,'invalid recovery request rejected');check(denied.headers.getSetCookie().length===0&&session.cookieHeader()===cookies,'rejected recovery preserves browser session');
      }
      for(const method of ['GET','HEAD','PUT','OPTIONS']){const denied=await read('/auth/recovery',{method,session});privatePolicy(denied);check(denied.status===405&&denied.headers.get('allow')==='POST','recovery supports only POST');}
      check(await calls()===before,'recovery boundary rejects before provider');
      const recovery=await stack.createAccount({label:'recovery',role:'member'}),disabledRecovery=await stack.createAccount({label:'recovery-disabled',role:'member',status:'disabled'});
      const unknown=stack.ownInvitationEmail('recovery-unknown-'+randomUUID()+'@example.invalid');
      for(const email of [recovery.email,unknown,disabledRecovery.email]){
        const response=await post(email,{Origin:app.origin},'/auth/recovery',session);privatePolicy(response);check(response.status===303&&response.headers.get('location')===app.origin+'/forgot-password?result=sent','recovery acknowledgment does not disclose account or membership');
        check(response.headers.getSetCookie().length===0&&session.cookieHeader()===cookies,'recovery neither establishes nor alters browser session');check(await response.text()==='','recovery does not echo email or provider data');
      }
      let messages=[];const deadline=Date.now()+10000;do{messages=await stack.readCapturedInvites(recovery.email);if(messages.length===1)break;await delay(100);}while(Date.now()<deadline);
      check(messages.length===1,'existing account receives one local recovery email');check((await stack.readCapturedInvites(unknown)).length===0,'unknown email receives no message');
      const href=messages[0].match(/href="([^"]+)"/)?.[1]?.replaceAll('&amp;','&'),link=new URL(href);
      check(link.origin===app.origin&&link.pathname==='/auth/confirm'&&link.searchParams.get('flow')==='recovery'&&link.searchParams.get('type')==='recovery'&&Boolean(link.searchParams.get('token_hash'))&&!link.searchParams.has('resume'),'ordinary recovery link cannot carry invitation authority');
      check((await app.request(link.pathname+link.search,{method:'HEAD'})).status===200,'recovery HEAD does not consume mail evidence');
      for(const mode of ['outage','rate-limit','malformed']){
        await read('/api/recovery-control',{method:'POST',body:mode});const start=await calls();
        try{const response=await post(unknown);privatePolicy(response);check(response.headers.get('location')===app.origin+'/forgot-password?result=sent'&&await response.text()==='','provider failure has same safe acknowledgment');check(await calls()===start+1,'recovery provider failure never retries');check(response.headers.getSetCookie().length===0,'recovery failure creates no session');}
        finally{await read('/api/recovery-control',{method:'POST',body:'off'});}
      }
      const secret='recovery-query-canary',query=await read('/forgot-password?email='+secret+'&next=https://foreign.invalid');check(query.status===303&&!query.headers.get('location').includes(secret),'request page canonicalizes sensitive query input');
      return 'Native guarded public recovery request, non-disclosing account/outage outcomes, preserved browser session, exact ordinary-recovery callback and real owned local mail.';
    });
    await scenario('admission',async()=>{
      for(const label of ['A','B','admin']){const response=await read('/api/subject',{session:users[label]});privatePolicy(response);check(response.status===200,'admission status');const data=await response.json();check(data.userId===accounts[label].id,'admission subject');check(data.role===(label==='admin'?'admin':'member'),'admission role');}
      for(const label of ['disabled','absent']){const response=await read('/api/subject',{session:users[label]});check(response.status===403,'membership denial');const result=await page(users[label]);check(result.body.includes('Access denied'),'denied HTML');for(const transport of ['json','native','fetched'])await deny(transport,users[label]);}
      check((await read('/api/subject')).status===401,'anonymous JSON');
      const anonymous=await read('/dashboard');const body=await anonymous.text();privatePolicy(anonymous);
      check(anonymous.status===307?new URL(anonymous.headers.get('location'),app.origin).href===app.origin+'/login?reason=authentication-required':body.includes('/login?reason=authentication-required'),'fixed login destination');
      for(const transport of ['json','native','fetched']){await deny(transport,undefined);await deny(transport,users.A,{admin:true});await success(transport,users.A);await success(transport,users.admin,{admin:true});}
    });
    await scenario('editable_metadata_cannot_admit_or_promote',async()=>{
      for(const label of ['absent','disabled','A']){
        const before=JSON.stringify(await stack.readMembership(accounts[label].id));
        await users[label].setAdmissionMetadata();users[label]=await fresh(label);
        check(JSON.stringify(await stack.readMembership(accounts[label].id))===before,'metadata cannot mutate membership');
        const response=await read('/api/subject',{session:users[label]});
        check(response.status===(label==='A'?200:403),'metadata cannot admit absent or disabled membership');
        if(label==='A')check((await response.json()).role==='member','metadata cannot promote role');
        for(const transport of ['json','native','fetched'])await deny(transport,users[label],{admin:true});
      }
      return 'Real self-edited Auth metadata and fresh sessions preserve missing/disabled denial and member role.';
    });
    const ownedEmail=label=>stack.ownInvitationEmail(`${label}-${randomUUID()}@example.invalid`);
    let adminQueryEmail='';
    const issue=async(email,session=users.admin,origin=app.origin,route='/api/invitations')=>{
      const response=await read(route,{session,method:'POST',headers:{'content-type':'application/json',Origin:origin},body:JSON.stringify({email})});
      privatePolicy(response);return {status:response.status,body:await response.json()};
    };
    const captured=async(email,count)=>{
      let messages=[];const deadline=Date.now()+5000;
      do{messages=await stack.readCapturedInvites(email);if(messages.length===count)break;await delay(100);}while(Date.now()<deadline);
      check(messages.length===count,'captured invite count');return messages;
    };
    await scenario('invitation_issuance_authorization',async()=>{
      for(const session of [undefined,users.A,users.disabled]){
        const email=ownedEmail('denied');const outcome=await issue(email,session??null);
        check([401,403].includes(outcome.status),'only active admin may issue');
        check(await stack.readInvitationForEmail(email)===null,'denied request has no reservation');await captured(email,0);
      }
      let email=ownedEmail('origin');check((await issue(email,users.admin,'https://foreign.invalid')).status===403,'wrong origin denied');
      check(await stack.readInvitationForEmail(email)===null,'wrong origin has no reservation');
      await stack.setMembership(accounts.admin.id,{role:'admin',status:'disabled'});
      email=ownedEmail('stale-admin');check((await issue(email)).status===403,'retained admin credentials cannot bypass disabled membership');
      check(await stack.readInvitationForEmail(email)===null,'stale admin has no reservation');
      await stack.setMembership(accounts.admin.id,{role:'admin',status:'active'});
      return 'Real guarded requests deny signed-out/member/disabled/stale-admin and foreign-origin issuance.';
    });
    const linkFrom=html=>new URL(html.match(/href="([^"]+)"/)?.[1]?.replaceAll('&amp;','&'));
    const prepareConfirmation=async(link,session)=>{
      const openProviderLink=async()=>{
        const response=await app.request(link.pathname+link.search,{session});privatePolicy(response);await audit(response);
        return response;
      };
      let response=await openProviderLink();
      // The full suite creates many owned invitations at one local origin.
      // Give its one-minute transport limit time to clear before retrying once.
      if(response.status===429){
        console.log('WAIT for local invitation confirmation rate window');
        await delay(61000,undefined,{signal:cancellation.signal});
        response=await openProviderLink();
      }
      check(response.status===303&&response.headers.get('location')===app.origin+'/auth/confirm',
        `provider URL becomes fixed clean location (HTTP ${response.status})`);
      check(response.headers.get('referrer-policy')==='no-referrer','confirmation suppresses referrer');
      const clean=await app.request('/auth/confirm',{session});privatePolicy(clean);const body=await clean.text();assertClean(body);
      check(clean.status===200&&body.includes('Accept invitation'),'clean static acceptance form');
      check(clean.headers.get('referrer-policy')==='same-origin','clean native acceptance preserves Origin without cross-origin referrers');
      const csrf=body.match(/name="csrf" value="([A-Za-z0-9_-]{43})"/)?.[1];check(Boolean(csrf),'form has CSRF only');return csrf;
    };
    const postConfirmation=async(session,csrf,requestOrigin=app.origin)=>{
      const response=await app.request('/auth/confirm',{session,method:'POST',headers:{Origin:requestOrigin,'content-type':'application/x-www-form-urlencoded'},body:'csrf='+csrf});privatePolicy(response);await audit(response);return response;
    };
    await scenario('recovery_confirmation_and_reset',async()=>{
      const writes=async()=>Number((await (await read('/api/completion-control')).json()).writes);
      const formData=(csrf,password)=>new URLSearchParams({csrf,password,passwordConfirmation:password}).toString();
      const reset=(session,body,headers={Origin:app.origin},route='/auth/reset-password')=>read(route,{session,method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',...headers},body});
      const authority=async(label)=>{
        const account=await stack.createAccount({label:'reset-'+label,role:'member'}),session=emptySession(stack);sessions.push(session);
        const sent=await read('/auth/recovery',{method:'POST',headers:{Origin:app.origin,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({email:account.email}).toString()});check(sent.status===303,'recovery request sent');
        let mail=[];const deadline=Date.now()+10000;do{mail=await stack.readCapturedInvites(account.email);if(mail.length)break;await delay(100);}while(Date.now()<deadline);check(mail.length===1,'captured recovery mail');const link=linkFrom(mail[0]);
        const wrong=new URL(link);wrong.searchParams.set('type','invite');check((await app.request(wrong.pathname+wrong.search)).status===400,'wrong recovery provider type rejected');
        const external=new URL(link);external.searchParams.set('next','https://foreign.invalid');check((await app.request(external.pathname+external.search)).status===400,'untrusted callback destination rejected');
        const prefetch=await app.request(link.pathname+link.search,{session,headers:{purpose:'prefetch'}});check(prefetch.status===200&&session.cookieHeader()==='','prefetch does not consume recovery');
        const head=await app.request(link.pathname+link.search,{method:'HEAD',session});check(head.status===200&&session.cookieHeader()==='','HEAD leaves recovery unused');
        const landing=await app.request(link.pathname+link.search,{session});privatePolicy(landing);check(landing.status===303&&landing.headers.get('location')===app.origin+'/auth/confirm','recovery token moves to protected transport');
        const confirmation=await read('/auth/confirm',{session}),html=await confirmation.text();check(confirmation.headers.get('referrer-policy')==='same-origin','native recovery confirmation preserves Origin');check(html.includes('Confirm password reset')&&!html.includes(link.searchParams.get('token_hash')),'clean explicit recovery confirmation');const csrf=html.match(/name="csrf" value="([A-Za-z0-9_-]{43})"/)?.[1];check(Boolean(csrf),'recovery confirmation CSRF');
        check((await postConfirmation(session,csrf,'https://foreign.invalid')).status===403,'foreign recovery confirmation rejected');
        check((await postConfirmation(session,'A'.repeat(43))).status===400,'wrong confirmation CSRF does not consume recovery');
        const accepted=await postConfirmation(session,csrf);check(accepted.status===303&&accepted.headers.get('location')===app.origin+'/reset-password','verified recovery destination');check(!session.cookieHeader().includes('volo-setup='),'recovery grants no invitation setup');
        check((await postConfirmation(session,csrf)).status===400,'recovery confirmation replay denied');
        const replay=emptySession(stack);sessions.push(replay);await app.request(link.pathname+link.search,{session:replay});const replayPage=await app.request('/auth/confirm',{session:replay}),replayCsrf=(await replayPage.text()).match(/name="csrf" value="([A-Za-z0-9_-]{43})"/)?.[1];check((await postConfirmation(replay,replayCsrf)).status===400&&!replay.cookieHeader().includes('auth-token'),'provider token replay establishes no session');
        const page=await read('/reset-password',{session});privatePolicy(page);const body=await page.text();check(page.status===200&&body.includes('name="passwordConfirmation"')&&body.includes('action="/auth/reset-password"'),'authorized native reset form');check(page.headers.get('referrer-policy')==='same-origin'&&body.includes('<meta name="referrer" content="same-origin"'),'authorized native reset preserves Origin');const resetCsrf=body.match(/name="csrf" value="([a-f0-9]{64})"/)?.[1];check(Boolean(resetCsrf),'reset form CSRF only');
        return {account,session,csrf:resetCsrf,link};
      };
      const f=await authority('success'),password='Reset-'+randomUUID()+'!',body=formData(f.csrf,password);invitationPasswords.add(password);const start=await writes();
      for(const [headers,route,input,status] of [[{},'/auth/reset-password',body,403],[{Origin:'https://foreign.invalid'},'/auth/reset-password',body,403],[{Origin:app.origin,'Sec-Fetch-Site':'cross-site'},'/auth/reset-password',body,403],[{Origin:app.origin},'/auth/reset-password?next=https://foreign.invalid',body,303],[{Origin:app.origin},'/auth/reset-password',body+'&password=duplicate',303]])check((await reset(f.session,input,headers,route)).status===status,'invalid reset request rejected');
      const grantValue=f.session.cookieHeader().match(/(?:^|; )volo-recovery=([^;]+)/)?.[1];check(Boolean(grantValue),'opaque recovery cookie');const grant={name:'volo-recovery',value:grantValue};
      const other=await fresh('B'),otherCookies=other.cookieHeader();const swapped=await read('/auth/reset-password',{method:'POST',headers:{Origin:app.origin,'content-type':'application/x-www-form-urlencoded',Cookie:otherCookies+'; '+grant.name+'='+grant.value},body});check(swapped.status===303&&swapped.headers.get('location')===app.origin+'/reset-password?result=link_required','borrowed grant cannot reset another user');
      check(await writes()===start,'reset guards deny before password write');
      const snapshot=f.session.clone(),responses=await Promise.all([reset(f.session,body),reset(snapshot,body)]);check(responses.filter(x=>x.headers.get('location')===app.origin+'/login?result=password_reset').length===1,'one concurrent reset succeeds');check(await writes()===start+1,'one password update across concurrent resets');
      const newSession=await signInSession(stack,{...f.account,password});sessions.push(newSession);check(newSession.userId===f.account.id,'new password authenticates original subject');check((await read('/api/subject',{session:newSession})).status===200,'membership remains active');
      check((await reset(snapshot,body)).headers.get('location')===app.origin+'/reset-password?result=link_required'&&await writes()===start+1,'reset grant cannot replay');
      const expired=await authority('expired');await stack.expireRecovery(expired.account.id);check((await reset(expired.session,formData(expired.csrf,password))).headers.get('location')===app.origin+'/reset-password?result=link_required'&&await writes()===start+1,'expired recovery authority cannot write');
      const uncertain=await authority('uncertain'),uncertainBody=formData(uncertain.csrf,password);await read('/api/completion-control',{method:'POST',body:'password-lost'});const before=await writes();
      try{const response=await reset(uncertain.session,uncertainBody);check(response.headers.get('location')===app.origin+'/reset-password?result=link_required','uncertain password outcome requires fresh recovery');check(await writes()===before+1,'uncertain update never retries');check((await reset(uncertain.session,uncertainBody)).headers.get('location')===app.origin+'/reset-password?result=link_required'&&await writes()===before+1,'uncertain grant consumed');}finally{await read('/api/completion-control',{method:'POST',body:'off'});}
      return 'Real explicit recovery confirmation, separate session-bound authority, origin/input/user/expiry denials, one concurrent password write, replay fencing and no retry after committed response loss.';
    });
    const confirmedSetup=async(session,invitation)=>{
      check(session.userId===invitation.auth_user_id,'persisted cookie has provider subject');
      const response=await app.request('/api/confirmation-session',{session});privatePolicy(response);const data=await response.json();
      check(data.session.code==='verified'&&data.session.subject===invitation.auth_user_id,'fresh request revalidates Auth subject');
      check(data.setup.status==='authorized'&&data.setup.invitationId===invitation.id,'fresh request reads committed session-bound setup');
      const setupPair=session.cookieHeader().split('; ').find(v=>v.startsWith('volo-setup='));check(Boolean(setupPair),'separate opaque setup cookie persisted');
      const swapped=await app.request('/api/confirmation-session',{headers:{Cookie:users.A.cookieHeader()+'; '+setupPair}});const swappedData=await swapped.json();check(swappedData.setup.status==='denied','another verified subject cannot inherit setup cookie');
      check(await stack.readMembership(invitation.auth_user_id)===null,'confirmation grants no membership');
      const denied=await app.request('/api/subject',{session});check(denied.status===403,'setup recipient cannot enter member API');
    };
    await scenario('invitation_issuance_mail',async()=>{
      diagnosticStage='issue';const email=ownedEmail('New+tag');adminQueryEmail=email.toUpperCase();
      const sendForm=(await app.invitationForms(users.admin)).find(form=>form.kind==='send');check(Boolean(sendForm),'actual send form exists');
      const response=await app.invitationAction(sendForm,{session:users.admin,fields:{email:` ${adminQueryEmail} `}});privatePolicy(response);await audit(response,accounts.admin.id);
      check(response.status===200&&(await response.text()).includes('Accepted for sending'),'actual native UI send accepted');
      diagnosticStage='read-invitation';const invitation=await stack.readInvitationForEmail(email);check(invitation?.status==='issued'&&invitation.version===1,'durable issued generation');
      diagnosticStage='read-attempts';const attempts=await stack.readSendAttempts(invitation.id);check(attempts.length===1&&attempts[0].outcome==='accepted','one accepted attempt');
      check(attempts[0].id===invitation.auth_user_id,'reserved UUID owns provider subject');
      diagnosticStage='track-subject';await stack.trackIssuedSubject(invitation.auth_user_id);diagnosticStage='read-subject';const user=await stack.readAuthUser(invitation.auth_user_id);
      check(user.email===email.toLowerCase(),'real provider stores case/whitespace normalized recipient');
      check(!user.email_confirmed_at,'issuance does not confirm email');diagnosticStage='read-membership';check(await stack.readMembership(invitation.auth_user_id)===null,'issuance grants no membership');
      diagnosticStage='captured-mail';const [html]=await captured(email,1);const href=html.match(/href="([^"]+)"/)?.[1]?.replaceAll('&amp;','&');check(Boolean(href),'mail has application link');
      const link=new URL(href);check(link.origin===app.origin&&link.pathname==='/auth/confirm','exact direct application callback');
      check(Boolean(link.searchParams.get('token_hash'))&&link.searchParams.get('type')==='invite','token hash and invite type present');
      check((await issue(email)).body.data?.code==='conflict','normalized duplicate cannot resend');await captured(email,1);
      for(const variant of [email.replace('+tag','+other'),email.replace('+tag','.tag')]){
        stack.ownInvitationEmail(variant);check((await issue(variant)).body.data?.code==='accepted','dot/plus variants remain distinct');
        const row=await stack.readInvitationForEmail(variant);await stack.trackIssuedSubject(row.auth_user_id);
        check(row.auth_user_id!==invitation.auth_user_id&&(await stack.readAuthUser(row.auth_user_id)).email===variant.toLowerCase(),'real provider preserves dot/plus identity');
      }
      diagnosticStage='confirm-initial';const session=emptySession(stack);sessions.push(session);
      for(const options of [{method:'HEAD'},{headers:{'Next-Router-Prefetch':'1'}},{headers:{Purpose:'prefetch'}}]){const noop=await app.request(link.pathname+link.search,{session,...options});privatePolicy(noop);check(noop.status===200&&noop.headers.getSetCookie().length===0,'scanner cannot create cookies or verify Auth');}
      check(!(await stack.readAuthUser(invitation.auth_user_id)).email_confirmed_at,'HEAD/prefetch leaves provider token unused');
      const wrongType=new URL(link);wrongType.searchParams.set('type','signup');
      const rejectedType=await app.request(wrongType.pathname+wrongType.search);privatePolicy(rejectedType);await audit(rejectedType);
      check(rejectedType.status===400&&!(await stack.readAuthUser(invitation.auth_user_id)).email_confirmed_at,'wrong provider type cannot consume acceptance');
      const oldCsrf=await prepareConfirmation(link,session),csrf=await prepareConfirmation(link,session);
      check(!(await stack.readAuthUser(invitation.auth_user_id)).email_confirmed_at,'GET leaves provider token unused');
      check((await postConfirmation(session,csrf,'https://foreign.invalid')).status===403,'foreign origin cannot accept');
      const oldForm=await postConfirmation(session,oldCsrf);check(oldForm.status===400&&!oldForm.headers.getSetCookie().some(v=>v.startsWith('volo-confirmation=')),'old form preserves latest transport cookie');
      check((await postConfirmation(session,csrf)).status===303,'explicit initial acceptance succeeds');await confirmedSetup(session,invitation);
      const replay=emptySession(stack);sessions.push(replay);const replayCsrf=await prepareConfirmation(link,replay);check((await postConfirmation(replay,replayCsrf)).status===400,'provider link replay cannot create authority');
      return 'Actual initial GET/HEAD/prefetch and explicit POST, two-tab CSRF fencing, persisted verified session, separate setup authority, replay denial and no membership.';
    });
    await scenario('invitation_confirmation_late_store_failure',async()=>{
      diagnosticStage='confirm-store-failure';const email=adminQueryEmail.toLowerCase().replace('+tag','+other'),row=await stack.readInvitationForEmail(email);await stack.trackIssuedSubject(row.auth_user_id);
      const link=linkFrom((await captured(email,1))[0]),session=emptySession(stack);sessions.push(session);const csrf=await prepareConfirmation(link,session);
      await app.request('/api/confirmation-failure',{method:'POST',body:'on'});
      try{const failed=await postConfirmation(session,csrf);check(failed.status===503,'late setup persistence failure is unavailable');
        check(!session.cookieHeader().includes('auth-token')&&!session.cookieHeader().includes('volo-setup'),'new Auth/setup cookies cleared after provider verification');
        check((await stack.readInvitationForEmail(email)).status==='issued','failed setup grants no durable snapshot');
        check(Boolean((await stack.readAuthUser(row.auth_user_id)).email_confirmed_at),'provider verification actually preceded store failure');
      }finally{await app.request('/api/confirmation-failure',{method:'POST',body:'off'});}
      return 'Real verifyOtp issued a session before injected local store failure; response clears new session/setup cookies, no membership or setup snapshot.';
    });
    await scenario('invitation_admin_queries',async()=>{
      const email=adminQueryEmail;check(Boolean(email),'owned initial invitation available');
      for(const headers of [{},{RSC:'1'},{RSC:'1','Next-Router-Prefetch':'1'}]){
        const allowed=await page(users.admin,headers,'/admin/invitations');privatePolicy(allowed.response);
        if(!headers['Next-Router-Prefetch']){check(allowed.body.includes(email),'admin receives owned recipient');check(allowed.body.includes('Accepted for sending'),'current actual relation outcome');}
        for(const session of [undefined,users.A]){
          const denied=await page(session,headers,'/admin/invitations');privatePolicy(denied.response);check(!denied.body.includes(email),'recipient absent for unauthorized reader');
          if(!headers['Next-Router-Prefetch'])check(session?denied.body.includes('Access denied'):denied.response.status===307?new URL(denied.response.headers.get('location'),app.origin).href===app.origin+'/login?reason=authentication-required':denied.body.includes('/login?reason=authentication-required'),'explicit denial or fixed login');
        }
      }
      try{
        await stack.setMembership(accounts.admin.id,{role:'admin',status:'disabled'});
        for(const headers of [{},{RSC:'1'}]){const denied=await page(users.admin,headers,'/admin/invitations');privatePolicy(denied.response);check(denied.body.includes('Access denied')&&!denied.body.includes(email),'disabled admin has no invitation data');}
      }finally{await stack.setMembership(accounts.admin.id,{role:'admin',status:'active'});}
      return 'Actual minimal PostgREST relation snapshot with admin/member/anonymous/disabled boundaries and private HTML/RSC responses; no extra email sends.';
    });
    await scenario('invitation_existing_accounts',async()=>{
      const unconfirmed=await stack.createAccount({label:'unconfirmed',role:null,emailConfirmed:false});
      for(const account of [accounts.A,accounts.disabled,unconfirmed]){
        const before=JSON.stringify(await stack.readAuthUser(account.id)),membership=JSON.stringify(await stack.readMembership(account.id));
        const result=await issue(account.email);check(result.body.data?.code==='conflict','existing account rejected');
        check(JSON.stringify(await stack.readAuthUser(account.id))===before,'existing Auth account unchanged');
        check(JSON.stringify(await stack.readMembership(account.id))===membership,'existing membership unchanged');await captured(account.email,0);
      }
      const email=ownedEmail('creation-race');const race=await issue(email,users.admin,app.origin,'/api/invitation-race');
      check(race.body.data?.code==='rejected','duplicate created after reservation rejects');
      const row=await stack.readInvitationForEmail(email),attempts=await stack.readSendAttempts(row.id);
      check(row.auth_user_id===null&&row.status==='pending_issuance'&&attempts[0].outcome==='rejected','competing identity never bound or issued');await captured(email,0);
      return 'Confirmed/unconfirmed/disabled accounts preserved, including a real account created between reservation and createUser.';
    });
    await scenario('invitation_parallel_reservations',async()=>{
      const email=ownedEmail('parallel');const results=await Promise.all([issue(email),issue(email.toUpperCase())]);
      check(results.filter(x=>x.body.data?.code==='accepted').length===1,'one send wins');
      check(results.filter(x=>x.body.data?.code==='conflict').length===1,'duplicate loses without send');
      const row=await stack.readInvitationForEmail(email);check((await stack.readSendAttempts(row.id)).length===1,'one durable attempt');await captured(email,1);
      return 'Concurrent normalized-email requests produce one reservation, subject and captured email.';
    });
    const renew=async(invitation,mode='normal',session=users.admin)=>{
      const response=await read('/api/invitation-renew/'+mode,{session,method:'POST',headers:{'content-type':'application/json',Origin:app.origin},body:JSON.stringify({invitationId:invitation.id,expectedVersion:invitation.version})});
      privatePolicy(response);return {status:response.status,body:await response.json()};
    };
    const setupRenewal=async(label)=>{
      const email=ownedEmail(label),initial=await issue(email);
      const failed=initial.body.data?.code!=='accepted',failedRow=failed?await stack.readInvitationForEmail(email):null;
      const attempt=failedRow?(await stack.readSendAttempts(failedRow.id)).at(-1):null;
      const category=failed?await stack.authFailureCategory():null;
      check(!failed,`initial accepted (HTTP ${initial.status}; code ${initial.body.data?.code??initial.body.error?.code??'none'}; outcome ${attempt?.outcome??'none'}; error ${attempt?.provider_error_code??'none'}; provider ${category?JSON.stringify(category):'none'}; session ${users.admin.expiresAt*1000>Date.now()?'unexpired':'expired'})`);
      const invitation=await stack.readInvitationForEmail(email);await stack.trackIssuedSubject(invitation.auth_user_id);return {email,invitation};
    };
    const acceptCompletionLink=async({email,invitation},link)=>{
      const session=emptySession(stack);sessions.push(session);
      const csrf=await prepareConfirmation(link,session);check((await postConfirmation(session,csrf)).status===303,'owned completion setup verified');
      const form=await app.request('/api/completion-form',{session});privatePolicy(form);const token=(await form.json()).csrf;check(/^[a-f0-9]{64}$/.test(token),'domain separated completion CSRF');
      return {email,invitation,session,csrf:token,password:'OwnedCompletion124!'};
    };
    const completionFixture=async label=>{
      const fixture=await setupRenewal(label);return acceptCompletionLink(fixture,linkFrom((await captured(fixture.email,1))[0]));
    };
    const completionCounts=async()=>await (await app.request('/api/completion-control')).json();
    const completionMode=mode=>app.request('/api/completion-control',{method:'POST',body:mode});
    const postCompletion=async(f,options={})=>{
      invitationPasswords.add(f.password);
      const response=await app.request(options.route??'/account/complete',{session:options.session??f.session,method:options.method??'POST',headers:{Origin:options.origin??app.origin,'content-type':'application/x-www-form-urlencoded'},body:(options.method&&options.method!=='POST')?undefined:options.body??new URLSearchParams({password:f.password,passwordConfirmation:f.password,csrf:options.csrf??f.csrf}).toString()});
      privatePolicy(response);await audit(response);check(response.headers.get('referrer-policy')==='no-referrer','completion referrer suppressed');return response;
    };
    const completionResult=(response,result)=>check(response.status===303&&response.headers.get('location')===app.origin+'/account/setup?result='+result,'fixed completion failure destination '+result);
    await scenario('invitation_setup_ui',async()=>{
      const f=await completionFixture('setup-ui'),counts=await completionCounts();
      const form=await page(f.session,{},'/account/setup'),html=form.body;privatePolicy(form.response);
      check(form.response.headers.get('referrer-policy')==='same-origin'&&html.includes('<meta name="referrer" content="same-origin"'),'authorized native setup preserves Origin');
      check(form.response.status===200&&html.includes('action="/account/complete"'),'verified setup renders native completion form');
      check(html.includes('method="POST"')||html.includes('method="post"'),'native POST');
      check(html.includes('name="password"')&&html.includes('name="passwordConfirmation"')&&html.includes('name="csrf"'),'only completion input contract');
      check(html.includes('autoComplete="new-password"')||html.includes('autocomplete="new-password"'),'password manager hints');
      check(html.includes('value="'+f.csrf+'"'),'existing domain separated CSRF rendered');
      check(!html.includes(f.invitation.id)&&!html.includes(f.invitation.auth_user_id)&&!html.includes(f.password),'no setup identifiers or password rendered');
      const registration=await page(f.session,{},'/register');privatePolicy(registration.response);
      check(registration.response.status===200&&registration.response.headers.get('referrer-policy')==='no-referrer','verified registration is private');
      check(registration.body.includes('Continue account setup')&&registration.body.includes('href="/account/setup"')&&!/<form\b/.test(registration.body),'verified invitation resumes password setup before registration');
      check(![f.email,f.invitation.id,f.csrf].some(value=>registration.body.includes(value)),'registration does not serialize invitation identity or authority');
      const registrationWithoutInvite=await page(users.absent,{},'/register');privatePolicy(registrationWithoutInvite.response);
      check(registrationWithoutInvite.body.includes('Open the invitation email')&&!registrationWithoutInvite.body.includes('Continue account setup'),'ordinary session cannot see application fields');
      check(await stack.readMembership(f.invitation.auth_user_id)===null,'reading registration does not create a membership');
      for(const result of ['invalid_input','password_rejected','retry_later','renew_invitation','access_denied']){
        const error=await page(f.session,{},'/account/setup?result='+result);privatePolicy(error.response);check(error.body.includes('role="alert"'),'recognized failure accessible');
      }
      const ordinary=await page(users.absent,{},'/account/setup');check(!ordinary.body.includes('name="password"')&&ordinary.body.includes('Invitation required'),'ordinary Auth session does not authorize setup');
      const anonymous=await page(undefined,{},'/account/setup');check(anonymous.response.status===307&&anonymous.response.headers.get('location')==='/login?reason=authentication-required','signed-out setup goes to fixed login');
      for(const headers of [{RSC:'1'},{RSC:'1','Next-Router-Prefetch':'1'}]){const navigation=await page(f.session,headers,'/account/setup');privatePolicy(navigation.response);if(!headers['Next-Router-Prefetch'])check(navigation.response.status===200&&navigation.body.includes(f.csrf),'verified RSC passes only authorized form props');}
      const forged=await page(users.absent,{},'/account/setup?result=completed&next=https://foreign.invalid&password=canary-query-password');privatePolicy(forged.response);
      check(!forged.body.includes('name="password"'),'generic session/query never authorize form');check(!forged.body.includes('canary-query-password'),`query password must not echo (HTTP ${forged.response.status})`);check(!forged.body.includes('foreign.invalid'),'query destination must not echo');
      const duplicate=await page(f.session,{},'/account/setup?result=retry_later&result=access_denied');check(!duplicate.body.includes('role="alert"'),'ambiguous result ignored');
      completionResult(await postCompletion(f,{body:new URLSearchParams({password:f.password,passwordConfirmation:'different-password',csrf:f.csrf}).toString()}),'invalid_input');
      const retried=await page(f.session,{},'/account/setup?result=invalid_input');check(retried.body.includes('name="password"')&&!retried.body.includes(f.password),'retry form keeps authority without password echo');
      check((await completionCounts()).writes===counts.writes,'GET/query/invalid form perform no password mutation');
      const done=await postCompletion(f);check(done.headers.get('location')===app.origin+'/account/application','native setup contract completes');
      const back=await page(f.session,{},'/account/setup');check(back.response.status===307&&back.response.headers.get('location')==='/account/application?from=account-setup','refresh/back rechecks the application and leaves setup without login loop');
      const stale=await completionFixture('setup-ui-revoked');await stack.revokeInvitation(stale.invitation.id,accounts.admin.id);
      const denied=await page(stale.session,{},'/account/setup');check(!denied.body.includes('name="password"'),'revoked authority does not render password form');
      const revokedRegistration=await page(stale.session,{},'/register');privatePolicy(revokedRegistration.response);
      check(revokedRegistration.body.includes('Open the invitation email')&&!revokedRegistration.body.includes('Continue account setup'),'revoked invitation cannot see application fields');
      return 'Actual setup page checks bound authority, native form/CSRF contract, safe accessible errors, rejected mismatch, applicant back navigation and revoked authority denial.';
    });
    await scenario('invitation_completion_native',async()=>{
      const f=await completionFixture('completion-success'),initialCounts=await completionCounts(),before=initialCounts.writes;
      const retained=f.session.clone();sessions.push(retained);
      check((await postCompletion(f,{origin:'https://foreign.invalid'})).status===403,'foreign completion Origin denied');
      completionResult(await postCompletion(f,{csrf:'d'.repeat(64)}),'invalid_input');
      const missing=emptySession(stack);sessions.push(missing);completionResult(await postCompletion(f,{session:missing}),'invalid_input');
      check((await postCompletion(f,{method:'GET'})).status===405,'GET completion cannot mutate');
      completionResult(await postCompletion(f,{route:'/account/complete?next=https://foreign.invalid'}),'invalid_input');
      completionResult(await postCompletion(f,{body:new URLSearchParams({password:f.password,passwordConfirmation:'different-password',csrf:f.csrf}).toString()}),'invalid_input');
      check((await completionCounts()).authReads===initialCounts.authReads,'Origin/CSRF/input/method checks run before any Auth reads or refresh');
      check((await completionCounts()).writes===before,'invalid completion never changes password');
      const policy=await app.request('/api/completion-policy',{session:f.session,method:'POST'});check((await policy.json()).code==='rejected','pinned Auth weak password definitely rejected');check((await completionCounts()).providerCode==='weak_password','real weak_password provider code characterized');
      const count=(await completionCounts()).writes,done=await postCompletion(f);check(done.status===303&&done.headers.get('location')===app.origin+'/account/application','successful completion opens application status');
      check(!f.session.cookieHeader().includes('volo-setup='),'success clears only setup cookie');
      check(f.session.cookieHeader().includes('auth-token'),'success retains Auth session');
      check(await stack.readMembership(f.invitation.auth_user_id)===null,'account setup does not create a membership');
      const draft=await page(f.session,{},'/account/application');privatePolicy(draft.response);
      check(draft.response.status===200&&draft.body.includes('Application draft'),'applicant sees their draft status');
      check(draft.body.includes(f.email)&&draft.body.includes('Submit application')&&draft.body.includes('https://policy.example.invalid/terms'),'verified draft exposes the executable registration form and configured policies');
      check(!draft.body.includes('type="file"')&&!draft.body.includes('name="email"')&&!draft.body.includes('name="password"'),'application accepts neither ID documents nor existing account credentials');
      const ordinary=await page(users.absent,{},'/account/application');privatePolicy(ordinary.response);
      check(ordinary.body.includes('Access denied')&&!ordinary.body.includes('Application draft'),'unrelated session does not see application status');
      const login=await signInSession(stack,{id:f.invitation.auth_user_id,email:f.email,password:f.password});sessions.push(login);check(login.userId===f.invitation.auth_user_id,'new password logs in same subject');
      const history=retained.clone();sessions.push(history);const replay=await postCompletion(f,{session:history});check(replay.status===303&&replay.headers.get('location')===app.origin+'/account/application','historical retry resumes the same application');
      check((await completionCounts()).writes===count+1,'historical retry does not repeat password');
      check((await read('/api/subject',{session:login})).status===403,'draft applicant cannot access the member API');
      check((await login.reviewPilotApplication(f.invitation.auth_user_id,0,'approved')).error==='42501','applicant cannot approve their account');
      const details={revision:'0', first_name:'Owned', last_name:'Aviator', username:'owned_aviator',
        certificate:'PPL-Private Pilot', certificate_number:'OWNED-123', ratings:'IR-Instrument Rating', home_airport:'KAJO',
        accepted_terms:'yes',terms_version:'terms-v1',accepted_privacy:'yes',privacy_version:'privacy-v1'};
      const submit=(fields,settings={})=>app.submitRegistration(fields,{session:login,formHtml:draft.body,...settings});
      const stalePolicy=await submit({...details,terms_version:'old'});
      check((await stalePolicy.text()).includes('The policies have changed'),'stale consent is rejected');
      const deniedSubmission=await submit(details,{session:users.absent});
      check((await deniedSubmission.text()).includes('Your session could not be verified')||deniedSubmission.status===403,'uninvited Auth session cannot submit a borrowed form');
      const submitted=await submit(details);
      check(submitted.status===303&&new URL(submitted.headers.get('location'),app.origin).pathname==='/account/application','registration POST redirects after submission');
      const pending=await page(login,{},'/account/application');privatePolicy(pending.response);
      check(pending.body.includes('Pending Verification')&&!pending.body.includes('Submit application')&&(await read('/api/subject',{session:login})).status===403,'submitted applicant remains outside the member workspace');
      const reviewRoute='/admin/applications/'+f.invitation.auth_user_id;
      const queue=await page(users.admin,{},'/admin/applications');
      check(queue.body.includes(f.email)&&queue.body.includes(reviewRoute),'registration enters the admin review queue');
      const detail=await page(users.admin,{},reviewRoute);
      check(detail.body.includes('OWNED-123'),'administrator sees the submitted pilot certificate number');
      check((await users.admin.reviewPilotApplication(f.invitation.auth_user_id,1,'under_review')).code==='recorded','active administrator starts review');
      check((await users.admin.reviewPilotApplication(f.invitation.auth_user_id,2,'additional_information_required','Confirm your home airport.')).code==='recorded','administrator requests a correction');
      const correction=await page(login,{},'/account/application');privatePolicy(correction.response);
      check(correction.body.includes('Confirm your home airport.')&&correction.body.includes('OWNED-123')&&correction.body.includes('Resubmit application'),'applicant can revise the prior submission in response to the request');
      const resubmitted=await submit({...details,revision:'3',home_airport:'KSNA'},{formHtml:correction.body});
      check(resubmitted.status===303,'native resubmission succeeds');
      const latest=await page(users.admin,{},reviewRoute);
      check(latest.body.includes('KSNA')&&latest.body.includes('Pending Verification'),'review page shows updated submission');
      check((await read('/api/subject',{session:login})).status===403,'resubmission still requires approval');
      check((await users.admin.reviewPilotApplication(f.invitation.auth_user_id,4,'under_review')).code==='recorded','updated application enters review');
      const decisions=await Promise.all([users.admin,users.admin.clone()].map(session=>session.reviewPilotApplication(f.invitation.auth_user_id,5,'approved')));
      check(decisions.map(result=>result.code).sort().join(',')==='already_recorded,recorded','concurrent approval is atomic and idempotent');
      check((await read('/api/subject',{session:login})).status===200,'approved pilot can access the member API with the retained session');
      await stack.setMembership(f.invitation.auth_user_id,{role:'member',status:'disabled'});completionResult(await postCompletion(f,{session:retained}),'access_denied');check((await completionCounts()).writes===count+1,'disabled historical retry does not change password');check((await stack.readMembership(f.invitation.auth_user_id)).status==='disabled','retry preserves disabled membership');
      return 'Production completion route: private native POST, Origin/CSRF/input/method denial, real weak_password rejection, same-subject password login, native registration and resubmission in the review queue, concurrent admin approval grants access once, disabled membership stays denied.';
    });
    await scenario('invitation_completion_failure_recovery',async()=>{
      for(const mode of ['password-lost','record-lost','record-failure','redeem-lost']){
        const f=await completionFixture('completion-'+mode),count=(await completionCounts()).writes;
        await completionMode(mode);let response;try{response=await postCompletion(f);}finally{await completionMode('off');}
        check((await completionCounts()).writes===count+1,'failure mode makes exactly one real password PUT');
        if(mode==='password-lost'){
          completionResult(response,'renew_invitation');completionResult(await postCompletion(f),'retry_later');check((await completionCounts()).writes===count+1,'unknown password response keeps reservation');check(await stack.readMembership(f.invitation.auth_user_id)===null,'unknown password grants no membership');
        }else if(mode==='record-failure'){
          completionResult(response,'retry_later');completionResult(await postCompletion(f),'password_rejected');check((await completionCounts()).providerCode==='same_password','real same_password provider rejection characterized');check(await stack.readMembership(f.invitation.auth_user_id)===null,'rejected same password grants no membership');
          f.password='OwnedCompletion124Changed!';check((await postCompletion(f)).headers.get('location')===app.origin+'/account/application','safe release allows corrected password');
        }else if(mode==='redeem-lost'){
          completionResult(response,'retry_later');check((await postCompletion(f)).headers.get('location')===app.origin+'/account/application','lost redemption response resumes history');check((await completionCounts()).writes===count+1,'lost redemption retry skips password');
        }else check(response.headers.get('location')===app.origin+'/account/application','lost record response reconciles committed evidence');
      }
      return 'Real owned password PUT response loss denies without replay; committed evidence reconciles; failed recording safely releases; same_password classified; lost redemption response resumes without another password PUT.';
    });
    await scenario('invitation_setup_binding_denials',async()=>{
      const f=await completionFixture('binding'),count=(await completionCounts()).writes;
      const foreign=users.absent.withSetupFrom(f.session);sessions.push(foreign);
      const alternate=(await signInOwnedInvitationSession(stack,f.invitation.auth_user_id)).withSetupFrom(f.session);sessions.push(alternate);
      for(const session of [foreign,alternate]){
        const response=await app.request('/api/confirmation-session',{session});privatePolicy(response);await audit(response,session.userId);
        const data=await response.json();check(data.session.code==='verified'&&data.setup.status==='denied','real verified identity/session cannot borrow setup');
        const registration=await page(session,{},'/register');privatePolicy(registration.response);
        check(registration.body.includes('Open the invitation email')&&!registration.body.includes('Continue account setup'),'borrowed setup cannot see application fields');
        completionResult(await postCompletion(f,{session}),'access_denied');
      }
      check((await completionCounts()).writes===count&&await stack.readMembership(f.invitation.auth_user_id)===null,'borrowed setup never changes password or admits');
      await confirmedSetup(f.session,f.invitation);
      const cases=['revoked','superseded','renewed','plus-email','dot-email'];
      for(const mode of cases){
        const invalid=await completionFixture('binding-'+mode),before=(await completionCounts()).writes;
        if(mode==='revoked')await stack.revokeInvitation(invalid.invitation.id,accounts.admin.id);
        else if(mode==='superseded'){
          const replacement=await setupRenewal('replacement');await stack.setInvitationTestState(invalid.invitation.id,mode,replacement.invitation.id);
        }else if(mode==='renewed'){
          check((await renew(invalid.invitation)).body.data?.code==='accepted','renewal creates new generation');
          check((await stack.readInvitationForEmail(invalid.email)).version===2,'old setup version fenced');
        }else{
          const email=mode==='plus-email'?invalid.email.replace('@','+tag@'):invalid.email.replace('-','.');
          stack.ownInvitationEmail(email);await stack.setOwnedAuthEmail(invalid.invitation.auth_user_id,email);
          check((await stack.readAuthUser(invalid.invitation.auth_user_id)).email===email,'real provider changed owned email');
        }
        const denied=await app.request('/api/confirmation-session',{session:invalid.session});privatePolicy(denied);await audit(denied,invalid.invitation.auth_user_id);
        const verified=await denied.json();
        check(verified.session.code==='verified'&&verified.session.subject===invalid.invitation.auth_user_id&&verified.setup.status==='denied','valid provider session cannot bypass invitation/email/version denial');
        completionResult(await postCompletion(invalid),'access_denied');
        check((await completionCounts()).writes===before&&await stack.readMembership(invalid.invitation.auth_user_id)===null,'denial precedes password and membership writes');
      }
      return 'Real verified wrong-subject and new same-subject session with copied setup cookies denied; revoked/superseded/renewed grants and changed dot/plus recipient emails denied before password writes.';
    });
    await scenario('invitation_age_and_independent_expiry',async()=>{
      const fixture=await setupRenewal('old-expiry');await stack.setInvitationTestState(fixture.invitation.id,'old');
      const original=linkFrom((await captured(fixture.email,1))[0]);await stack.setInvitationTestState(fixture.invitation.id,'expired-provider');
      const expired=emptySession(stack);sessions.push(expired);const csrf=await prepareConfirmation(original,expired);
      check((await postConfirmation(expired,csrf)).status===400,'real provider rejects expired invitation link');
      check(await stack.readMembership(fixture.invitation.auth_user_id)===null&&(await stack.readInvitationForEmail(fixture.email)).status==='issued','provider expiry leaves old invitation eligible');
      const renewal=await renew(fixture.invitation);
      if(renewal.body.data?.code!=='accepted'){
        const attempt=(await stack.readSendAttempts(fixture.invitation.id)).find(attempt=>attempt.invitation_version===2);
        check(false,`old invitation can renew expired provider link (HTTP ${renewal.status}; code ${renewal.body.data?.code??renewal.body.error?.code??'none'}; outcome ${attempt?.outcome??'none'}; error ${attempt?.provider_error_code??'none'}; provider ${JSON.stringify(await stack.authFailureCategory())})`);
      }
      let row=await stack.readInvitationForEmail(fixture.email);check(row.auth_user_id===fixture.invitation.auth_user_id&&row.created_at.startsWith('2000-01-01'),'renewal preserves old invitation and subject');
      let f=await acceptCompletionLink({email:fixture.email,invitation:row},linkFrom((await captured(fixture.email,2)).find(html=>linkFrom(html).searchParams.has('resume'))));
      await confirmedSetup(f.session,row);await stack.assertSetupLifetime(row.id);
      const before=(await completionCounts()).writes;await stack.setInvitationTestState(row.id,'expired-setup');
      const denied=await app.request('/api/confirmation-session',{session:f.session});privatePolicy(denied);await audit(denied,row.auth_user_id);
      const verified=await denied.json();check(verified.session.code==='verified'&&verified.setup.status==='denied','setup expires independently of valid provider session');completionResult(await postCompletion(f),'access_denied');
      check((await completionCounts()).writes===before&&await stack.readMembership(row.auth_user_id)===null,'expired setup never changes password or admits');
      await delay(1100);check((await renew(row)).body.data?.code==='accepted','expired setup can renew verification without expiring invitation');
      row=await stack.readInvitationForEmail(fixture.email);
      f=await acceptCompletionLink({email:fixture.email,invitation:row},linkFrom((await captured(fixture.email,3)).find(html=>linkFrom(html).searchParams.get('type')==='recovery')));
      check((await postCompletion(f)).headers.get('location')===app.origin+'/account/application','renewed old invitation completes');
      const deniedMember=await read('/api/subject',{session:f.session});privatePolicy(deniedMember);
      check(deniedMember.status===403&&await stack.readMembership(row.auth_user_id)===null,'old invitation creates an application without granting protected access');
      return 'Backdated real provider token rejected; year-2000 invitation stays eligible through invite/recovery renewal; separate 30-minute setup expires before password writes and fresh verification opens the same applicant account.';
    });
    await scenario('invitation_completion_concurrency',async()=>{
      const f=await completionFixture('completion-race'),before=(await completionCounts()).writes;
      const requests=[f.session.clone(),f.session.clone()];sessions.push(...requests);
      const results=await Promise.all(requests.map(session=>postCompletion(f,{session})));
      check(results.some(response=>response.headers.get('location')===app.origin+'/account/application'),'one concurrent completion succeeds');
      for(const response of results)check([app.origin+'/account/application',app.origin+'/account/setup?result=retry_later'].includes(response.headers.get('location')),'other completion resumes safely or reports busy');
      check((await completionCounts()).writes===before+1,'concurrent completion makes one real provider password PUT');
      const row=await stack.readInvitationForEmail(f.email),member=await stack.readMembership(row.auth_user_id);
      check(row.status==='redeemed'&&member===null,'one atomic application redemption without membership');
      for(const session of requests){
        const response=await read('/api/subject',{session});privatePolicy(response);check(response.status===403,'fresh concurrent session still lacks member access');
      }
      check((await postCompletion(f)).headers.get('location')===app.origin+'/account/application'&&(await completionCounts()).writes===before+1,'historical duplicate skips another password change');
      return 'Two independent native requests produce one password PUT, one redeemed invitation and an application without member access; duplicate completion is idempotent.';
    });
    await scenario('invitation_renewal_real_transports',async()=>{
      diagnosticStage='renew-unconfirmed';const {email,invitation}=await setupRenewal('renewal');
      const form=(await app.invitationForms(users.admin)).find(form=>form.kind==='renew'&&form.fields.some(([key,value])=>key==='invitationId'&&value===invitation.id));check(Boolean(form),'actual renewal form exists');
      for(const session of [undefined,users.A,users.disabled]){
        const denied=await app.invitationAction(form,{session});privatePolicy(denied);await audit(denied,session===users.A?accounts.A.id:session===users.disabled?accounts.disabled.id:undefined);
        check((await stack.readInvitationForEmail(email)).version===1,'forged UI action cannot renew');await captured(email,1);
      }
      const foreign=await app.invitationAction(form,{session:users.admin,origin:'https://foreign.invalid'});await audit(foreign,accounts.admin.id);check((await stack.readInvitationForEmail(email)).version===1,'foreign origin cannot renew');await captured(email,1);
      const sent=await app.invitationAction(form,{session:users.admin,transport:'fetched'});privatePolicy(sent);await audit(sent,accounts.admin.id);const sentBody=await sent.text();
      const renewalFeedback=['Authentication required.','Access denied.','Access service unavailable.','Invalid input.','Unable to complete request.','Send failed.','The invitation changed','Needs review.','Unable to complete the request.'].find(message=>sentBody.includes(message))??'unrecognized';
      const renewalAttempt=(await stack.readSendAttempts(invitation.id)).find(attempt=>attempt.invitation_version===2);
      const renewalOutcome=['started','accepted','rejected','unknown'].includes(renewalAttempt?.outcome)?renewalAttempt.outcome:'none';
      const renewalError=['timeout','provider_rejected','rate_limited','provider_unavailable','identity_conflict','unknown'].includes(renewalAttempt?.error_code)?renewalAttempt.error_code:'none';
      check(sentBody.includes('Accepted for sending'),`actual fetched UI renewal accepted (HTTP ${sent.status}; feedback ${renewalFeedback}; session ${users.admin.expiresAt*1000>Date.now()?'unexpired':'expired'}; attempt ${renewalOutcome}/${renewalError})`);
      const stale=await app.invitationAction(form,{session:users.admin});privatePolicy(stale);await audit(stale,accounts.admin.id);check((await stale.text()).includes('invitation changed'),'stale UI retry explains conflict');await captured(email,2);
      let row=await stack.readInvitationForEmail(email);check(row.version===2&&row.auth_user_id===invitation.auth_user_id&&row.invited_by_user_id===invitation.invited_by_user_id,'same subject and inviter, next version');
      const messages=await captured(email,2);const html=messages.find(m=>linkFrom(m).searchParams.has('resume'));check(Boolean(html),'resend proof retained');
      let link=linkFrom(html);check(link.searchParams.get('type')==='invite','unconfirmed invitation transport');
      const oldLink=linkFrom(messages.find(m=>!linkFrom(m).searchParams.has('resume'))),oldSession=emptySession(stack);sessions.push(oldSession);const oldCsrf=await prepareConfirmation(oldLink,oldSession);check((await postConfirmation(oldSession,oldCsrf)).status===400,'original initial provider link cannot authorize a renewed generation');
      let attempt=(await stack.readSendAttempts(row.id)).find(a=>a.invitation_version===2);const proof=await stack.readSendProof(attempt.id);check(proof?.transport==='invite'&&!proof.consumed_at,'proof persisted before send');
      diagnosticStage='verify-owned-invite';const inviteSession=emptySession(stack);sessions.push(inviteSession);const inviteCsrf=await prepareConfirmation(link,inviteSession);
      const races=await Promise.all([postConfirmation(inviteSession,inviteCsrf),postConfirmation(inviteSession.clone(),inviteCsrf)]);check(races.filter(r=>r.status===303).length===1,'one concurrent explicit accept succeeds');
      // Apply the winning response to the owned browser after both race responses.
      inviteSession.applyResponse(races.find(r=>r.status===303));await confirmedSetup(inviteSession,row);
      check(Boolean((await stack.readSendProof(attempt.id)).consumed_at),'invite proof consumed atomically with setup');
      let verified={subjectId:row.auth_user_id,resume:link.searchParams.get('resume'),type:'invite'};
      const consume=()=>stack.consumeSendProof(attempt.id,row.version,verified.subjectId,verified.resume,verified.type);
      await stack.checkpointAuth(row.auth_user_id);await delay(1100);
      diagnosticStage='renew-confirmed';check((await renew(row)).body.data?.code==='accepted','confirmed recovery resend accepted');
      await stack.checkpointAuth(row.auth_user_id,true);row=await stack.readInvitationForEmail(email);check(row.version===3&&row.auth_user_id===invitation.auth_user_id,'confirmed resend retains subject');
      const recovery=(await captured(email,3)).find(m=>linkFrom(m).searchParams.get('type')==='recovery');check(Boolean(recovery),'dedicated recovery captured');
      link=linkFrom(recovery);check(Boolean(link.searchParams.get('resume')),'recovery callback retains proof');
      const ordinary=new URL(link);ordinary.searchParams.delete('resume');check((await app.request(ordinary.pathname+ordinary.search)).status===400,'ordinary recovery without invitation proof never reaches provider verification');
      attempt=(await stack.readSendAttempts(row.id)).find(a=>a.invitation_version===3);verified={subjectId:row.auth_user_id,resume:link.searchParams.get('resume'),type:'recovery'};
      check((await stack.consumeSendProof(attempt.id,row.version,verified.subjectId,verified.resume,'invite')).code==='conflict','wrong transport fails');
      check((await stack.consumeSendProof(attempt.id,row.version,verified.subjectId,'','recovery')).code==='conflict','ordinary recovery without proof denied');
      const recoverySession=emptySession(stack);sessions.push(recoverySession);const recoveryCsrf=await prepareConfirmation(link,recoverySession);check((await postConfirmation(recoverySession,recoveryCsrf)).status===303,'proof-bearing recovery accepts explicitly');await confirmedSetup(recoverySession,row);
      check(Boolean((await stack.readSendProof(attempt.id)).consumed_at),'recovery proof consumed atomically');
      await delay(1100);const overlap=await Promise.all([consume(),renew(row)]);
      check(['conflict','stale'].includes(overlap[0].code)&&overlap[1].body.data?.code==='accepted',`proof consumption and renewal serialize (consume ${overlap[0].code}; renewal HTTP ${overlap[1].status}, ${overlap[1].body.data?.code??overlap[1].body.error?.code??'none'})`);
      check((await consume()).code==='stale','renewal fences previous generation');check(await stack.readSendProof(attempt.id)===null,'old proof removed');row=await stack.readInvitationForEmail(email);
      const currentAttempt=(await stack.readSendAttempts(row.id)).find(a=>a.invitation_version===4);check(!(await stack.readSendProof(currentAttempt.id)).consumed_at,'old consumer cannot consume new proof');
      await stack.revokeInvitation(row.id,accounts.admin.id);check((await renew(row)).body.data?.code==='conflict','terminal renewal denied');await captured(email,4);
      check(await stack.readMembership(row.auth_user_id)===null,'renewals grant no membership');
      return 'Real invite and recovery tokens verified against the same owned subject; single-use and stale proof fences; SQL asserts unchanged password hash, confirmation, ban and role during recovery send.';
    });
    await scenario('invitation_renewal_concurrency_and_authorization',async()=>{
      const {email,invitation}=await setupRenewal('renew-race');
      for(const [actor,session] of [['anonymous',null],['member',users.A],['disabled',users.disabled]]){
        // Test current role admission, not the 120s fixture JWT crossing the
        // SDK's 90s refresh margin between Proxy and the read-only route guard.
        // Expired/rotating sessions have their own scenarios below.
        if(session)await session.refresh();
        const remaining=session?Math.floor(session.expiresAt-Date.now()/1000):null;
        check(!session||remaining>90,'authorization fixture starts outside the SDK refresh margin');
        const result=await renew(invitation,'normal',session);
        const category=[401,403].includes(result.status)?null:await stack.authFailureCategory();
        check([401,403].includes(result.status),`non-admin renewal denied (actor ${actor}; HTTP ${result.status}; code ${result.body.error?.code??result.body.data?.code??result.body.code??'none'}; remaining ${remaining??'absent'}; provider ${category?JSON.stringify(category):'none'})`);
      }
      const outcomes=await Promise.all([renew(invitation),renew(invitation)]);check(outcomes.filter(r=>r.body.data?.code==='accepted').length===1,'one concurrent send');
      check(outcomes.filter(r=>r.body.data?.code==='conflict').length===1,'one stale loser');
      const row=await stack.readInvitationForEmail(email);check(row.version===2&&(await stack.readSendAttempts(row.id)).length===2,'one new attempt');await captured(email,2);
    });
    await scenario('invitation_renewal_uncertainty',async()=>{
      for(const mode of ['lost-response','lost-record']){
        const {email,invitation}=await setupRenewal(mode);check((await renew(invitation,mode)).body.data?.code==='pending_reconciliation','uncertainty fails closed');
        const row=await stack.readInvitationForEmail(email);await captured(email,2);check(row.status==='pending_issuance','uncertainty never issues');
        const blocked=await renew(row);check(blocked.body.data?.code==='pending_reconciliation',`unresolved generation blocks another send (HTTP ${blocked.status}; code ${blocked.body.error?.code??blocked.body.code??'none'}; session ${users.admin.expiresAt*1000>Date.now()?'unexpired':'expired'})`);await captured(email,2);
        const inspectForm=(await app.invitationForms(users.admin)).find(form=>form.kind==='inspect'&&form.fields.some(([key,value])=>key==='invitationId'&&value===row.id));if(!inspectForm){const current=await app.request('/admin/invitations',{session:users.admin}),html=await current.text();check(false,`uncertain row offers status check (HTTP ${current.status}; session ${users.admin.expiresAt*1000>Date.now()?'unexpired':'expired'}; target ${html.includes(row.id)}; denied ${html.includes('Access denied')}; unavailable ${html.includes('unavailable')}; login ${html.includes('authentication-required')})`);}
        const checked=await app.invitationAction(inspectForm,{session:users.admin});privatePolicy(checked);await audit(checked,accounts.admin.id);check((await checked.text()).includes('Needs review'),'UI inspection does not infer receipt from Auth state');await captured(email,2);
        if(mode==='lost-record'){
          check((await renew(row,'reconcile')).body.data?.code==='accepted','original trusted provider response resolves');
          const resolved=await stack.readInvitationForEmail(email),attempt=(await stack.readSendAttempts(row.id)).find(a=>a.invitation_version===2);
          check(resolved.status==='issued'&&attempt.outcome==='started'&&attempt.reconciled_outcome==='accepted','separate resolution preserves original outcome');await captured(email,2);
        }
      }
      return 'Lost response remains unresolved; lost recording reconciles only from the in-process original response, without another email.';
    });
    if(!process.argv.includes('--scenario')){
      await scenario('current_membership',async()=>{
        users.A=await fresh('A');
        const retained=users.A.cookieHeader();await stack.setMembership(accounts.A.id,{role:'member',status:'disabled'});
        check((await read('/api/subject',{session:users.A})).status===403,'disabled current row');check(users.A.cookieHeader()===retained,'unchanged credentials');for(const transport of ['json','native','fetched'])await deny(transport,users.A);
        await stack.setMembership(accounts.A.id,{role:'member',status:'active'});check((await read('/api/subject',{session:users.A})).status===200,'reactivated membership');await success('json',users.A);
      });
      await scenario('role_downgrade',async()=>{
        users.admin=await fresh('admin');
        const retained=users.admin.cookieHeader();await stack.setMembership(accounts.admin.id,{role:'member',status:'active'});
        for(const transport of ['json','native','fetched'])await deny(transport,users.admin,{admin:true});check(users.admin.cookieHeader()===retained,'unchanged admin credentials');
        await stack.setMembership(accounts.admin.id,{role:'admin',status:'active'});await success('json',users.admin,{admin:true});
      });
      await scenario('real_rls',async()=>{
        for(const label of ['A','admin']){
          const session=users[label],own=await session.membership('GET',accounts[label].id),foreign=await session.membership('GET',accounts.B.id);
          check(own.status===200&&own.rows.length===1&&own.rows[0].user_id===accounts[label].id,'own RLS row');check(foreign.status===200&&foreign.rows.length===0,'foreign RLS row');
          for(const [method,target,body] of [['POST','absent',{user_id:accounts.absent.id,role:'member',status:'active'}],['PATCH',label,{role:'admin'}],['PATCH','disabled',{status:'active',disabled_at:null,disabled_reason:null}],['DELETE',label,undefined]]){
            const before=JSON.stringify(await stack.readMembership(accounts[target].id));const result=await session.membership(method,accounts[target].id,body);
            check(result.status>=400||Array.isArray(result.rows)&&result.rows.length===0,'RLS write rejection');check(JSON.stringify(await stack.readMembership(accounts[target].id))===before,'RLS row unchanged');
          }
        }
      });
      for(const [name,mode] of [['malformed_session','malformed'],['corrupted_signature','signature']])await scenario(name,async()=>{
        const invalid=invalidSession(await fresh('A'),mode);sessions.push(invalid);
        check((await read('/api/subject',{session:invalid})).status===401,'invalid credential status');await deny('json',invalid);
      });
      await scenario('explicit_refresh',async()=>{
        const session=await fresh('A'),before=session.cookieHeader(),retained=session.clone();sessions.push(retained);await session.refresh();
        check(session.cookieHeader()!==before,'real credential rotation');check(retained.cookieHeader()===before,'retained jar isolation');check((await read('/api/subject',{session})).status===200,'refreshed access');
      });
      await scenario('parallel_identity_isolation',async()=>{
        const exercise=async(label)=>{const session=label?users[label]:undefined;
          for(const headers of [{Accept:'text/html'},{RSC:'1'},{RSC:'1','Next-Router-Prefetch':'1'}]){const {response,body}=await page(session,headers);privatePolicy(response);if(session&&!headers['Next-Router-Prefetch'])check(body.includes(accounts[label].id),`${headers.RSC?'own navigation RSC subject':'own HTML subject'} (HTTP ${response.status}; session ${session.expiresAt*1000>Date.now()?'unexpired':'expired'}; login ${body.includes('/login?reason=authentication-required')}; unavailable ${body.includes('unavailable')})`);if(!session)check(!/subject:/.test(body),'anonymous private content');}
          const response=await read('/api/subject',{session});privatePolicy(response);check(response.status===(session?200:401),'isolated JSON status');
        };
        for(const label of ['A','B',null,'B','A',null])await exercise(label);
        await Promise.all(['A','B',null].map(exercise));
        const before=app.effects().length;await Promise.all([mutate('json',{session:users.A}),mutate('fetched',{session:users.B})]);
        const callers=app.effects().slice(before).map(x=>x.userId);check(callers.length===2&&callers.includes(accounts.A.id)&&callers.includes(accounts.B.id),'concurrent effect callers');
      });
      await scenario('origin_matrix',async()=>{
        for(const transport of ['json','native','fetched']){for(const origin of [null,'https://foreign.example.invalid','null']){const response=await deny(transport,users.A,{origin});privatePolicy(response);}await success(transport,users.A);}
      });
      await scenario('private_cache',async()=>{
        for(const session of [users.A,users.B,users.disabled,undefined]){privatePolicy(await read('/api/subject',{session}));const result=await page(session);privatePolicy(result.response);}
        privatePolicy(await read('/'));
        const publicResponse=await read('/api/health');check(publicResponse.status===200,'public control');check(!/no-store/.test(publicResponse.headers.get('cache-control')??''),'public cacheability');
        const html=await (await read('/login')).text(),asset=html.match(/(?:src|href)="([^" ]*\/_next\/static\/[^" ]+)"/)?.[1];check(Boolean(asset),'static control asset');const staticResponse=await read(asset);check(staticResponse.status===200,'static control status');check(/max-age|immutable/.test(staticResponse.headers.get('cache-control')??''),'static cacheability');
      });
      await scenario('retained_credentials_after_logout',async()=>{
        const session=await fresh('A'),retained=session.clone();sessions.push(retained);await session.signOut();const observations=await retained.probeRetainedCredentials();
        check(observations.refresh==='rejected','revoked refresh cannot establish session');
        const application=await read('/api/subject',{session:retained});
        // The guard promises current verified user + membership, not instant JWT revocation.
        check(application.status===(observations.user==='accepted'?200:401),'application matches real Auth user verification');
        if(observations.user==='rejected')await deny('json',retained);
        return {...observations,application:application.status===200?'accepted':'rejected',contract:'Unexpired access-token acceptance is measured separately from refresh revocation.'};
      });
      await scenario('natural_expiry',async()=>{
        const completion=await completionFixture('expired-completion'),completionCookies=completion.session.cookieHeader();
        const started=Date.now(),valid=await fresh('A'),independent=await fresh('B'),terminated=await fresh('B'),invalid=terminated.clone();sessions.push(invalid);await terminated.signOut();
        const concurrent=[valid,valid.clone(),valid.clone()];sessions.push(...concurrent.slice(1));
        const before=valid.cookieHeader(),wait=Math.max(valid.expiresAt,independent.expiresAt,invalid.expiresAt,completion.session.expiresAt)*1000+2000-Date.now();check(wait>0&&wait<=180000,'bounded real expiry');
        // Short waits allow a cancellation signal to reach owned cleanup promptly.
        let remaining=wait;while(remaining>0){const step=Math.min(remaining,1000);await delay(step,undefined,{signal:cancellation.signal});remaining-=step;}
        await Promise.all([...concurrent.map(session=>({session,id:accounts.A.id})),{session:independent,id:accounts.B.id}].map(async({session,id})=>{
          const response=await read('/api/subject',{session,expectedUserId:id});privatePolicy(response);check(response.status===200,'concurrent expired refresh recovered');check((await response.json()).userId===id,'immutable refresh subject');
          check(response.headers.getSetCookie().length>0&&session.cookieHeader()!==before,'Proxy persisted rotated cookies');
          const next=await read('/api/subject',{session,expectedUserId:id});check(next.status===200&&(await next.json()).userId===id,'next request identity from returned cookies');
        }));
        const completed=await postCompletion(completion);check(completed.headers.get('location')===app.origin+'/account/application','expired completion session refreshes through writable handler');
        check(completed.headers.getSetCookie().some(v=>v.includes('auth-token'))&&completion.session.cookieHeader()!==completionCookies,'completion persists refreshed Auth cookies');
        const application=await page(completion.session,{},'/account/application');check(application.response.status===200&&application.body.includes('Application draft'),'next request opens the same applicant draft from returned cookies');
        const bad=await read('/api/subject',{session:invalid});privatePolicy(bad);if(bad.status!==401){const observed=await invalid.probeRetainedCredentials();check(false,`expired invalid refresh denied (HTTP ${bad.status}; real refresh ${observed.refreshStatus??0}/${observed.refreshCode??observed.refresh})`);}await deny('json',invalid);check(Date.now()-started<=240000,'expiry scenario deadline');
        return {accessLifetimeSeconds:120,waitBoundSeconds:180,scenarioBoundSeconds:240};
      });
      await scenario('credential_leaks',async()=>{await app.scanStatic(assertClean);assertClean(app.diagnostics());});
    }
    }
    }
  }
}catch(error){
  if(stack)summary.authFailureCategory=await stack.authFailureCategory();
  if(error.fixtureDiagnostic)summary.fixtureDiagnostic=error.fixtureDiagnostic;
  if(error.operation)summary.setupOperation={operation:error.operation,status:error.httpStatus??'transport',...(error.authCode?{code:error.authCode}:{})};
  console.error(`Setup stage: ${setupStage}`);
  const missingDocker=error.message==='Real local Auth stack requires a running Docker engine; no simulated fallback';
  console.error(error.message.startsWith('Integration scenario failed:')||missingDocker?error.message:'Real Auth integration failed during setup or cleanup; no credentials logged');process.exitCode=1;
  if(!summary.scenarios.some(x=>x.status==='failed'))summary.scenarios.push({name:'setup',status:'failed',evidence:missingDocker?'Docker unavailable':`Service/fixture setup failed (${['configuration','start','status','credentials'].includes(error.setupStage)?error.setupStage:setupStage}); raw output withheld`});
}
finally{
  try{await app?.close();}catch{process.exitCode=1;summary.scenarios.push({name:'fixture_cleanup',status:'failed'});}
  try{await stack?.close();}catch(error){process.exitCode=1;summary.scenarios.push({name:'stack_cleanup',status:'failed',evidence:error.cleanupStage??'unknown',...(error.cleanupDiagnostic?{diagnostic:error.cleanupDiagnostic}:{})});}
  process.off('SIGINT',interrupt);process.off('SIGTERM',interrupt);
  if(!process.argv.includes('--cleanup')){await mkdir(evidenceDirectory(root),{recursive:true});await writeFile(path.join(evidenceDirectory(root),'summary.json'),JSON.stringify(summary,null,2)+'\n');}
}
