// Lane tests own an exact set of ftk_ops_* bindings. Other suites create organizations in
// the same database, so automatic binding pauses until the returned function runs.
const lanes=['p01','p05','p06','p07','p07_privacy'];
const trigger=(db,state)=>db.query(`alter table core.organizations ${state} trigger bind_new_organization_workers`);
export async function isolateOpsScopes(db){
 await trigger(db,'disable');
 for(const lane of lanes)await db.query(`delete from private.${lane}_worker_scopes where db_role=$1`,['ftk_ops_'+lane]);
 return ()=>trigger(db,'enable');
}
