import { createHash } from "node:crypto";

// User-approved official no-op only. Updates require source review and new hashes.
// https://tanstack.com/devtools/latest/docs/production#event-client-in-production
const hashes = {
  "noop.js": "9b1c0e338ac0028133748e41f93ae8ce01e88d399e34458ef58228175f4527d1",
  "index.js": "f7ae9df3a963f030bf393a10a4d9a50a9acead12aed9756d79c8281d35d69026",
};
export function verifiedNoop(file, version, bytes) {
  return (
    version === "0.5.2" &&
    Object.hasOwn(hashes, file) &&
    createHash("sha256").update(bytes).digest("hex") === hashes[file]
  );
}

// Only browser-safe UI modules and the Turkish shared locale data may enter the SPA.
export function forbiddenWorkspaceModule(id) {
  return /apps\/(?:backend|web1)\/|packages\/(?!ui\/src\/|i18n\/locales\/tr\/common\.json$)|design-reference\//.test(
    id,
  );
}
