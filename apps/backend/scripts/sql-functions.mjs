import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {connect} from './db.mjs';

const directory=new URL('../database/functions/',import.meta.url),migrations=new URL('../supabase/migrations/',import.meta.url);
// Most migrations patch the live text, so these functions have no complete source in any migration.
export async function currentFunctions(db){
 const written=fs.readdirSync(migrations).filter(n=>n.endsWith('.sql')).map(n=>fs.readFileSync(new URL(n,migrations),'utf8')).join('\n');
 const {rows}=await db.query(`select n.nspname||'.'||p.proname||'.sql' file,p.prosrc body,pg_get_functiondef(p.oid) definition
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('core','private','api_v1','api_read') and p.prokind in ('f','p')
  order by 1,pg_get_function_identity_arguments(p.oid) collate "C"`);
 const files={};
 for(const {file,body,definition} of rows)if(!written.includes(body))files[file]=(files[file]??'')+definition.trimEnd()+';\n';
 return files;
}
export const storedFunctions=()=>Object.fromEntries((fs.existsSync(directory)?fs.readdirSync(directory):[]).map(n=>[n,fs.readFileSync(new URL(n,directory),'utf8')]));
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const db=await connect();
 try{
  const files=await currentFunctions(db);
  fs.rmSync(directory,{recursive:true,force:true});fs.mkdirSync(directory);
  for(const [name,text] of Object.entries(files))fs.writeFileSync(new URL(name,directory),text);
  console.log(`${Object.keys(files).length} files written to database/functions`);
 }finally{await db.end();}
}
