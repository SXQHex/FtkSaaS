import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
// Agent instructions and local tooling are outside the application source tree.
// Scope is the repository root only: nested CLAUDE.md files keep their area owner.
const safePath=p=>!p.includes('\\')&&!p.split('/').some(s=>!s||s==='.'||s==='..');
export const isAgentTooling=p=>typeof p==='string'&&(p==='CLAUDE.md'||p.startsWith('.agents/')||p.startsWith('.claude/'))&&safePath(p);
// Claude Code settings and hooks can run commands, allow tools and start MCP servers.
// They stay agent tooling for test selection but remain trusted policy surface.
export const isAgentExecutionConfig=p=>isAgentTooling(p)&&(p==='.claude/settings.json'||p.startsWith('.claude/hooks/'));
// Personal Claude Code settings are never tracked.
export const isLocalAgentSettings=p=>p==='.claude/settings.local.json';
// The root CLAUDE.md only imports reviewed instructions; rules live in AGENTS.md under document acceptance.
export function checkClaudeEntry(text){
 for(const line of text.split(/\r?\n/))if(line.trim()&&!/^@[^\s@]+$/.test(line.trim()))throw Error('CLAUDE_ENTRY_CONTENT '+JSON.stringify(line.slice(0,80)));
 return true;
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
 const file=new URL('../../../../CLAUDE.md',import.meta.url);
 if(fs.existsSync(file))checkClaudeEntry(fs.readFileSync(file,'utf8'));
 console.log('Agent tooling entry checked');
}
