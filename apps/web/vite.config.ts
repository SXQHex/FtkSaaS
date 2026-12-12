import { mkdirSync, writeFileSync } from "node:fs";
import { devtools } from "@tanstack/devtools-vite";
import { coverageConfigDefaults, defineConfig } from "vitest/config";
import { fileURLToPath, URL } from "node:url";
import type { ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import tailwindcss from "@tailwindcss/vite";

const installE2eOAuthRedirect = (server: Pick<ViteDevServer, "middlewares">) => {
  server.middlewares.use((request, response, next) => {
    if (request.method !== "GET" || request.url?.split("?")[0] !== "/auth/v1/authorize") {
      return next();
    }
    response.writeHead(302, { Location: "/auth/callback?code=fixture-google-code" });
    response.end();
  });
};

const isE2eStaticBuild = (mode: string) =>
  mode === "e2e" && ["auth", "public"].includes(process.env.FTK_E2E_BUILD ?? "");

export default defineConfig(({ command, mode }) => ({
  ...(command === "build" && isE2eStaticBuild(mode)
    ? {
        build: {
          manifest: true,
          // Raw semantic token locks intentionally inspect authored custom properties.
          cssMinify: false,
          ...(process.env.FTK_E2E_BUILD === "auth"
            ? {
                rolldownOptions: {
                  input: {
                    app: fileURLToPath(new URL("./index.html", import.meta.url)),
                    locale: fileURLToPath(new URL("./src/i18n/index.ts", import.meta.url)),
                    query: fileURLToPath(new URL("./src/lib/query-client.ts", import.meta.url)),
                  },
                  preserveEntrySignatures: "strict" as const,
                },
              }
            : {}),
        },
      }
    : {}),
  cacheDir: command === "serve" ? process.env.FTK_VITE_CACHE_DIR : undefined,
  plugins: [
    ...(command === "serve" && mode === "development" ? [devtools()] : []),
    {
      name: "e2e-http-response-bytes",
      apply: (_config, env) => env.command === "serve" && env.mode === "e2e",
      configureServer(server) {
        server.middlewares.use((_request, response, next) => {
          // Keep large Vite module strings out of the Node 26 HTTP fast path.
          // https://github.com/nodejs/node/issues/66870
          const end = response.end.bind(response);
          response.end = (
            ...args: [
              chunk?: unknown,
              encoding?: BufferEncoding | (() => void),
              callback?: () => void,
            ]
          ) => {
            const [chunk, encoding] = args;
            if (typeof chunk === "string") {
              args[0] = Buffer.from(chunk, typeof encoding === "string" ? encoding : undefined);
            }
            return Reflect.apply(end, undefined, args) as typeof response;
          };
          next();
        });
      },
    },
    {
      name: "e2e-oauth-redirect",
      apply: (_config, env) => env.command === "serve" && env.mode === "e2e",
      configureServer: installE2eOAuthRedirect,
      configurePreviewServer: installE2eOAuthRedirect,
    },
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
    }),
    react(),
    tailwindcss(command === "build" && isE2eStaticBuild(mode) ? { optimize: false } : {}),
    {
      name: "record-production-modules",
      apply: (_config, env) => env.command === "build" && !isE2eStaticBuild(env.mode),
      generateBundle(_options, bundle) {
        const modules = Object.values(bundle).flatMap((chunk) =>
          chunk.type === "chunk" ? Object.keys(chunk.modules) : [],
        );
        const directory = fileURLToPath(new URL("./.tmp/", import.meta.url));
        mkdirSync(directory, { recursive: true });
        writeFileSync(
          new URL("./.tmp/production-modules.json", import.meta.url),
          JSON.stringify(modules),
        );
      },
    },
  ],
  test: {
    ...(!process.env.CI ? { maxWorkers: 1, fileParallelism: false } : {}),
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "tests/**/*.test.ts"],
    restoreMocks: true,
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        ...coverageConfigDefaults.exclude,
        "src/routeTree.gen.ts",
        "src/i18n/generated/**",
        "src/test/**",
      ],
    },
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
}));
