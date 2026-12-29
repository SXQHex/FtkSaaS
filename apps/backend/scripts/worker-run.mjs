import pg from 'pg';
// Process wrapper shared by the p01, p05 and p06 workers: login check, loop and shutdown.
export async function runWorker(name,tick){
 const prefix=name.toUpperCase()+'_WORKER_',connectionString=process.env[prefix+'DATABASE_URL'],org=process.env[prefix+'ORG_ID'];
 const once=!process.argv.includes('--loop'),intervalMs=Number(process.env[prefix+'INTERVAL_MS']??5000);
 const stop=new AbortController(),{signal}=stop;process.once('SIGINT',()=>stop.abort());process.once('SIGTERM',()=>stop.abort());
 if(!connectionString||!org)throw Error(`${prefix}DATABASE_URL and ${prefix}ORG_ID required`);
 if(!Number.isInteger(intervalMs)||intervalMs<1000)throw Error('INVALID_WORKER_INTERVAL');
 const client=new pg.Client({connectionString});await client.connect();
 try{
  const access=(await client.query("select current_user role,pg_has_role(session_user,$1,'member') worker",[`ftk_${name}_worker`])).rows[0];
  if(!access.worker||['postgres','service_role','supabase_admin','authenticator'].includes(access.role))throw Error('DEDICATED_WORKER_LOGIN_REQUIRED');
  do{
   if(signal.aborted)break;
   const results=await tick(client,org); // each claim/domain command commits separately
   console.log(JSON.stringify({claimed:results.length,succeeded:results.filter(r=>r.ok).length,failed:results.filter(r=>!r.ok).length}));
   if(once)break;
   await new Promise(resolve=>{const timer=setTimeout(done,intervalMs);function done(){clearTimeout(timer);signal.removeEventListener('abort',done);resolve();}signal.addEventListener('abort',done,{once:true});});
  }while(!signal.aborted);
 }finally{await client.end();}
}
