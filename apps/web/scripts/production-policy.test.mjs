import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { forbiddenWorkspaceModule, verifiedNoop } from "./production-policy.mjs";
const root = new URL("../node_modules/@tanstack/devtools-event-client/", import.meta.url);
for (const file of ["noop.js", "index.js"]) {
  test(`permits the reviewed official 0.5.2 ${file} only`, () => {
    const bytes = readFileSync(new URL(`dist/esm/${file}`, root));
    assert.equal(verifiedNoop(file, "0.5.2", bytes), true);
    assert.equal(verifiedNoop(file, "0.5.1", bytes), false);
    assert.equal(
      verifiedNoop(
        file,
        "0.5.2",
        Buffer.concat([bytes, Buffer.from(";dispatchEvent(new Event('x'))")]),
      ),
      false,
    );
    assert.equal(verifiedNoop("plugin.js", "0.5.2", bytes), false);
  });
}
test("rejects the active implementation even at the approved version", () => {
  assert.equal(
    verifiedNoop("plugin.js", "0.5.2", readFileSync(new URL("dist/esm/plugin.js", root))),
    false,
  );
});

test("only the shared browser translation JSON is permitted from the i18n package", () => {
  assert.equal(forbiddenWorkspaceModule("/repo/packages/i18n/locales/tr/common.json"), false);
  assert.equal(forbiddenWorkspaceModule("/repo/packages/ui/src/button.tsx"), false);
  for (const id of [
    "/repo/packages/i18n/audit.mjs",
    "/repo/packages/i18n/locales/tr/audit-export.json",
    "/repo/packages/i18n/locales/tr/common.json.js",
    "/repo/packages/i18n/locales/en/common.json",
    "/repo/packages/api-contracts/schema/contract.json",
    "/repo/apps/backend/service.ts",
    "/repo/design-reference/button.tsx",
  ])
    assert.equal(forbiddenWorkspaceModule(id), true, id);
});
