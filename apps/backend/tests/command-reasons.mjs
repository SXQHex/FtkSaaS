import assert from 'node:assert/strict';import pg from 'pg';

// Every reason a fixture gives to a real command must come back on its audit
// row, whichever suite sends it. A preview keeps its reason for the command
// that applies it.
const given=request=>{
 const one=[request.reason,request.change?.reason,request.work_calendar_exception?.reason].find(x=>typeof x==='string'&&x.trim());
 if(one)return [one.trim()];
 return [...request.entries??[],...request.corrections??[]].map(x=>x?.reason?.trim()).filter(Boolean);
};
const previews=new Map();let connection;
const open=url=>connection??=(async()=>{const db=new pg.Client({connectionString:url});await db.connect();db.connection.stream.unref();return db;})();
export async function verifyRecordedReason(url,operation,request,data){
 const reasons=given(request);
 if(!data||typeof data!=='object')return;
 const previewed=data.preview?.id??data.id;
 if(/_preview_v1$/.test(operation)&&previewed){if(reasons.length)previews.set(previewed,reasons);return;}
 const expected=reasons.length?reasons:previews.get((request.preview??request.impact_approval)?.id)??[];
 if(!expected.length||!data.operation_id)return;
 const {rows}=await (await open(url)).query('select reason from core.audit_events where operation_id=$1 and action=$2',[data.operation_id,operation]);
 if(rows.length)assert(rows.some(row=>expected.every(reason=>row.reason?.includes(reason))),operation+' keeps its reason on the audit row');
 return rows.length>0;
}
