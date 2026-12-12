# AGENTS.md

## Architecture

pnpm monorepo originally created on Replit. The private Achieva deployment uses a Sites Worker and D1. See README.md for build and verification commands.

- `artifacts/achieva-student/` — React + Vite app with workspace views in `src/academic`, local development middleware in `server/local.mjs` and a hosted entry point in `server/worker.ts`. The root build packages the frontend and API together.
- `artifacts/mockup-sandbox/` — component preview sandbox; not deployed.
- `artifacts/api-server/` — Express API scaffold; not deployed and not called by the frontend.
- `lib/` — OpenAPI spec, generated React Query client and Zod schemas, Drizzle DB package.

## Legacy Netlify configuration

- `netlify.toml` sets the build command (`pnpm --filter @workspace/achieva-student... run build`), the publish directory, Node 24, and the SPA fallback redirect.
- `redwood.toml` is only a marker so the Netlify CLI skips its monorepo project-selection prompt. This is not a RedwoodJS project; don't delete it without checking CLI deploys.
- `package.json` pins `packageManager` to pnpm 10, which is needed for `catalog:` versions and the `minimumReleaseAge` setting in `pnpm-workspace.yaml`.

## Conventions and gotchas

- Use pnpm only; a `preinstall` script rejects npm and yarn.
- Both `vite.config.ts` files fall back to `PORT=5173` and `BASE_PATH=/` when those env vars are missing, so production builds don't need them. Replit still sets them for its dev servers.
- If the API server or database is ever brought to Netlify, use Netlify Functions and Netlify Database rather than the Replit autoscale setup in `.replit`.
