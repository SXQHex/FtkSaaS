import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {auditDictionary,auditPublication,buildAuditDictionary} from '../../../packages/i18n/audit.mjs';

const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const common=()=>read('../../../packages/i18n/locales/tr/common.json');
const extra=read('../../../packages/i18n/locales/tr/audit-export.json');
const contract=read('../../../packages/api-contracts/schema/contract.json');
const build=catalog=>buildAuditDictionary(catalog,extra,contract);

test('audit publication uses only its owned common translation keys',()=>{
 assert.deepEqual(build(common()),auditDictionary('tr'));
 assert.equal(auditPublication('tr',1).content.text,JSON.stringify(build(common())));
 const unused=common();
 unused.audit.actions.series_membership.done='frontend-only text';
 assert.throws(()=>build(unused),/UNUSED_SHARED_TRANSLATION: audit.actions.series_membership.done/);
 const missing=common();
 delete missing.audit.actions.series_membership.name;
 assert.throws(()=>build(missing),/MISSING_SHARED_TRANSLATION: audit.actions.series_membership.name/);
 const duplicate=common();
 duplicate.audit.trackingStates.pending='ambiguous state';
 assert.throws(()=>build(duplicate),/DUPLICATE_SHARED_STATE: pending/);
});
