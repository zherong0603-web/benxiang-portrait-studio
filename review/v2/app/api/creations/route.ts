import {isInvitePilot} from '@/lib/portrait-v2/invite-pilot';
import {readPilotLibrary} from '@/lib/portrait-v2/invite-library';
import {publicCreation} from '@/lib/public-portrait';
import {env} from 'cloudflare:workers';
import {context,portraitReadContext,readOnlyPortraitRequest,run,json,body} from '@/lib/server';
import {createSession,getSession} from '@/lib/creations';
import {generationCapability,recoverAttempts} from '@/lib/generation';
export const dynamic='force-dynamic';
export async function GET(request:Request){return run(async()=>{
 const readOnly=readOnlyPortraitRequest(request);
 const library=readOnly && isInvitePilot(env) && new URL(request.url).searchParams.get('library')==='1';
 const {db,owner}=await (readOnly?portraitReadContext(request,library):context(request));
 if(library)return json(await readPilotLibrary(db,owner));
 if(!readOnly)await recoverAttempts(db,env);
 const rows=await db.prepare('SELECT id FROM portrait_sessions WHERE owner_id=? ORDER BY created_at DESC LIMIT 100').bind(owner).all<{id:string}>();
 const sessions=(await Promise.all(rows.results.map(r=>getSession(db,owner,r.id,{readOnly})))).map(publicCreation);
 return json(readOnly?{sessions}:{sessions,capability:await generationCapability(db,env,owner)});
})}
export async function POST(request:Request){return run(async()=>{const {db,bucket,owner}=await context(request,true);return json({session:publicCreation(await createSession(db,bucket,owner,await body(request),env))},201)})}
