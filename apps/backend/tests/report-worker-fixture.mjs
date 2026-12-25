import pg from 'pg';
import {randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import {context,must} from './api-client.mjs';
import {newUuidV7 as key} from '../scripts/uuid.mjs';
// A tenant-scoped real native worker login; never a service-role worker shortcut.
export async function reportWorker(t,db,org){
 const role='report_discovery_'+key().replaceAll('-',''),password=randomBytes(24).toString('hex');
 await db.query(`create role "${role}" login password '${password}'`);await db.query(`grant ftk_p06_worker to "${role}"`);await db.query('insert into private.p06_worker_scopes values($1,$2)',[role,org]);
 const url=new URL(context().env.DB_URL);url.username=role;url.password=password;const worker=new pg.Client({connectionString:url.href});await worker.connect();
 t.after(async()=>{try{await worker.end();await db.query('delete from private.p06_worker_scopes where db_role=$1',[role]);await db.query(`drop role "${role}"`);}finally{await db.end();}});
 const bank=()=>Array.from({length:4096},key);
 return {async drain(failed=[]){for(let i=0;i<10;i++){const jobs=(await worker.query('select private.p06_jobs_claim($1,$2,10) jobs',[org,bank()])).rows[0].jobs;if(!jobs.length)return;for(const j of jobs){const result=(await worker.query('select private.p06_worker_execute($1,$2,$3) result',[j.operation,j.request,bank()])).rows[0].result;if(result.ok)continue;if(!failed.includes(result.error.code))assert.fail(JSON.stringify(result));}}throw Error('Native report worker did not drain within fixture bound');}};
}

// The file of a finished export, as the person who may download it receives it.
export async function exportFile(user,org_id,center_id,job_id){
 const {env}=context(),response=await fetch(env.API_URL+'/functions/v1/backend-v1/report_file_get_v1?download=csv',{method:'POST',headers:{apikey:env.ANON_KEY,authorization:'Bearer '+user.jwt,'content-type':'application/json'},body:JSON.stringify({client_api_version:1,request_id:key(),operation_key:key(),org_id,center_id,job_id})});
 return {status:response.status,type:response.headers.get('content-type'),name:response.headers.get('content-disposition'),bytes:Buffer.from(await response.arrayBuffer())};
}
// An audit export as its reader gets it: started, written by the worker, downloaded.
export async function auditFile(worker,user,org_id,center_id,body={}){
 const {job_id}=await must(user,'audit_center_export_v1',{org_id,center_id,...body},key());await worker.drain();
 const file=await exportFile(user,org_id,center_id,job_id);assert.equal(file.status,200);assert.equal(file.type,'text/csv; charset=utf-8');assert.equal(file.name,`attachment; filename="audit-${job_id}.csv"`);
 const text=file.bytes.toString('utf8');assert.equal(text[0],'\ufeff');const lines=text.slice(1).trimEnd().split('\r\n');
 return {job_id,csv:text.slice(1),lines,row_count:lines.length-1};
}
