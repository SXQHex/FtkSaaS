import { readFileSync } from "node:fs";

// Resolve the hashed modules in the same test-only bundle as the app. These
// entries are not exported in the separate production artifact.
type Manifest = Record<string, { file: string }>;
export function authBuildAsset(source: string) {
  const manifest = JSON.parse(
    readFileSync(new URL("../.tmp/e2e-build/auth/.vite/manifest.json", import.meta.url), "utf8"),
  ) as Manifest;
  const file = manifest[source]?.file;
  if (!file || !/^assets\/[\w.-]+\.js$/.test(file))
    throw new Error(`Missing E2E build module: ${source}`);
  return `/${file}`;
}
