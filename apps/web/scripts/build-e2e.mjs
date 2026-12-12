import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const vite = fileURLToPath(new URL("../node_modules/vite/bin/vite.js", import.meta.url));

// The two test builds use only loopback/synthetic transport configuration. The
// production dist and its module audit are independent and remain untouched.
for (const variant of ["auth", "public"]) {
  const authenticated = variant === "auth";
  const origin = authenticated ? "http://127.0.0.1:4175" : "http://127.0.0.1:4173";
  execFileSync(
    process.execPath,
    [vite, "build", "--mode", "e2e", "--outDir", `.tmp/e2e-build/${variant}`],
    {
      cwd: root,
      stdio: "inherit",
      env: {
        ...process.env,
        FTK_E2E_BUILD: variant,
        VITE_SUPABASE_URL: authenticated ? origin : "",
        VITE_SUPABASE_PUBLISHABLE_KEY: authenticated ? "public-test-key" : "",
        VITE_APP_ORIGIN: origin,
        VITE_PUBLIC_GATEWAY_URL: authenticated ? origin : "",
        VITE_TURNSTILE_SITE_KEY: authenticated ? "e2e-provider-stub-key" : "",
      },
    },
  );
}
