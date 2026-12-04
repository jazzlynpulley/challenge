# People Directory

A small server-rendered React app made of three parts:

| Folder                   | What it is                                                                                         |
| ------------------------ | -------------------------------------------------------------------------------------------------- |
| `framework/`             | Fastify server, client hydration runtime, and an MSW mock of the people API (works offline).       |
| `caching-fetch-library/` | `useCachingFetch` hook plus helpers to preload on the server and transfer the cache to the client. |
| `application/`           | The People Directory UI.                                                                           |

## Quick start

```bash
nvm use        # Node version comes from .nvmrc (Node 26 LTS)
npm ci
npm start      # builds, then serves on http://localhost:3000
```

| Route                | What it shows                                                                      |
| -------------------- | ---------------------------------------------------------------------------------- |
| `/`                  | Landing page with links to the other two routes.                                   |
| `/appWithoutSSRData` | Server renders "Loading…", the browser fetches the data once and renders it.       |
| `/appWithSSRData`    | Fully server-rendered (works with JavaScript off). The browser makes no API calls. |

## Scripts

| Script                            | Purpose                                                                                 |
| --------------------------------- | --------------------------------------------------------------------------------------- |
| `npm start`                       | Production build, then run the server with source maps enabled.                         |
| `npm run build`                   | Bundle `dist/server.js` and `dist/client.js` with esbuild (minified, with source maps). |
| `npm run typecheck`               | `tsc --noEmit` over the whole project.                                                  |
| `npm run lint` / `lint:fix`       | ESLint (TypeScript and React Hooks rules).                                              |
| `npm run format` / `format:check` | Prettier.                                                                               |
| `npm test` / `test:watch`         | Vitest unit tests (jsdom).                                                              |
| `npm run check`                   | Everything CI runs except the build: typecheck, lint, format check, tests.              |
| `npm run msw:init`                | Regenerate `framework/mock-server/mockServiceWorker.js` for the installed MSW version.  |

## What was added to the project, and why

The starting point was a `package.json` with an esbuild script and a default `tsconfig.json`. These are the changes:

### Runtime and dependency hygiene

- **`.nvmrc` (26) and `engines`.** Node 20 reached end of life in April 2026. The tools below need Node `^22.22 || ^24.15 || >=26`, so `engines` states that range and `.nvmrc` picks the current LTS. CI reads the same file, so local and CI versions can't drift apart.
- **`private: true`, and the incorrect `main` field removed.** This is an application, so it must never be published to npm.
- **`package-lock.json` is committed, and CI runs `npm ci`,** so installs are reproducible. Dev tools are pinned to exact versions because their upgrades often bring new lint or type errors, and Dependabot raises those upgrades as PRs.
- **MSW is pinned exactly (`2.15.0`).** The browser worker script must match the library version. Before this change, `^2.3.0` had installed 2.15 next to a 2.3.1 worker, which caused a version-mismatch warning and a `TypeError` in the browser console. I regenerated the worker and fixed the `msw.workerDirectory` config (it pointed at a `mockServer` folder that doesn't exist), so MSW's postinstall keeps the worker in sync from now on.
- **npm `allowScripts`.** npm 11 blocks dependency install scripts by default. Only `esbuild` (binary check) and `msw` (worker sync) are allowed. `fsevents` is denied because nothing here needs it.
- **esbuild upgraded from 0.21 to 0.28.** Vitest's Vite peer needs it, and 0.21 was very old.

### Build

- Entry points now name the real `.ts`/`.tsx` files instead of `.js` names that don't exist (esbuild was only finding them by accident).
- Added `--sourcemap` and explicit targets (`node22` for the server, `es2020` for the browser). `npm start` runs Node with `--enable-source-maps`, so production stack traces point at the TypeScript source.

### TypeScript (`tsconfig.json`)

- Swapped the generated boilerplate for a short, commented config.
- `moduleResolution: "Bundler"` plus `noEmit` and `isolatedModules`. esbuild and Vitest do the compiling, and `tsc` only type-checks. `isolatedModules` catches the code that per-file transpilers can't handle.
- Turned on `strict` plus a few extra checks (`noImplicitReturns`, `noFallthroughCasesInSwitch`, `noImplicitOverride`).
- Added an explicit `include`/`exclude` so the generated MSW worker and `dist/` are never checked.
- TypeScript is now a real dev dependency. Before this, the project had no `typescript` package at all, so "passes a type-check" couldn't actually be verified.
- I stayed on TypeScript 6.0 instead of 7, because `typescript-eslint` doesn't support 7 yet.

### Linting and formatting

- **ESLint 10 (flat config) with `typescript-eslint` and `eslint-plugin-react-hooks`.** The Hooks rules matter most in this repo, since the main deliverable is a hook. I left out `eslint-plugin-react` because it doesn't support ESLint 10 yet. TypeScript already covers most of what it checks.
- **Prettier**, using the style the code already had (single quotes, trailing commas). Formatting is left entirely to Prettier, so ESLint has no style rules.
- **`.editorconfig`** for editors that don't run Prettier.

### Testing

- **Vitest with jsdom and React Testing Library.** Vitest runs TypeScript and JSX with no extra config and is fast. `caching-fetch-library/cachingFetch.test.tsx` has 14 tests covering:
  - de-duplication: three components, one request
  - cache reuse for components that mount later
  - separate cache entries per URL
  - HTTP errors and network errors
  - server rendering both with and without preloaded data
  - serialize/initialize round trip with no client fetch
  - XSS-safe serialization
  - error transfer
  - malformed input
  - `wipeCache` racing an in-flight request
- I checked the acceptance criteria end to end with headless Chrome. `/appWithoutSSRData` renders 75 people from 1 API request. `/appWithSSRData` renders 75 people with 0 API requests, and also renders with JavaScript disabled. That script isn't committed yet (see next steps).

### CI and maintenance

- **GitHub Actions (`.github/workflows/ci.yml`)** runs on pushes to `main` and on PRs: `npm ci`, typecheck, lint, format check, tests, build. It cancels superseded runs, has read-only permissions and a timeout.
- **Dependabot** sends weekly npm updates (dev dependencies grouped into one PR) and monthly GitHub Actions updates.

### Repository hygiene

- **`.gitignore`** covers `node_modules`, `dist`, coverage, logs, `.env*`, `.DS_Store` and `.idea/`.
- `.DS_Store` and `.idea/` were committed in the first commit. The `.gitignore` won't remove files git already tracks, so they still need `git rm -r --cached .DS_Store .idea`. I haven't done that, because it rewrites what is tracked and should be its own commit.

## The caching fetch library

The code is in `caching-fetch-library/cachingFetch.ts`. Its public API is unchanged, and no application or framework source was edited to make it work.

- **Store.** A module-level `Map<url, state>`. Each state is an immutable `{ isLoading, data, error }` object.
- **Hook.** `useCachingFetch` reads the store with `useSyncExternalStore`, which avoids tearing and re-renders only when that URL's entry changes. It gets server and hydration snapshots for free.
- **One request per URL.** In-flight requests are kept in a second map. Any number of components asking for the same URL share one `fetch`.
- **Fetching happens in `useEffect`,** never during render. The server therefore never fires a request it won't wait for, and the client's first render (loading) matches the server HTML, so hydration doesn't mismatch.
- **`preloadCachingFetch`** awaits the same de-duplicated fetch. After it resolves, rendering is synchronous and complete.
- **Serialization.** `serializeCache` emits a JSON array of `{ url, data }` / `{ url, error }` entries, then URI-encodes it.
  - Why encode: the framework inlines the string inside `'…'` in a `<script>` tag. Raw JSON containing `'`, `\` or `</script>` from the API would break the page or allow XSS. URI encoding contains none of those characters and round-trips exactly.
  - Errors are transferred too, so the client renders the same error the server did instead of a hydration mismatch.
- **Failures** (non-2xx responses, network errors) become `error` state, not thrown exceptions.
- **`wipeCache`** clears the cache and the in-flight map. A response that arrives after a wipe is dropped, so it can't refill a cache that is meant to be empty.

## Known issues

### Framework

1. **The cache is shared by all server requests.** The framework calls `wipeCache()` at the start of each request, but awaits a network call before rendering. If two requests overlap, B can wipe A's preloaded data, or A can serialize B's data into its HTML. With per-user data that becomes a data leak. The fix needs a request-scoped cache, for example a cache instance passed through React context, or `AsyncLocalStorage` on the server. That means changing the framework/library contract, which the challenge doesn't allow.
2. **Initial data is injected as `'${initialData}'`** inside an inline script. Any library that returns raw JSON can break the page or open an XSS hole. Safer: `<script type="application/json" id="__DATA__">` with `<` escaped, read with `JSON.parse(textContent)`. An inline script also needs a CSP nonce once a Content-Security-Policy is added.
3. **MSW runs unconditionally in the production server and the browser.** It should sit behind an environment flag, or a dev-only entry point, so real deployments hit the real API and don't ship the worker.
4. **There is no `/favicon.ico`,** so every page logs a 404 in the console.
5. **Server settings are hard-coded:** port `3000`, no `HOST`, no graceful shutdown on `SIGTERM`, no compression, and no cache headers for `client.js`. A bundle name with a content hash plus long-lived caching would be the usual setup.
6. **`client.js` is about 460 KB minified.** React DOM plus MSW are bundled in production. Removing MSW (item 3) and code splitting would shrink it.
7. **`validateData` runs once per component per render,** which is 151 schema validations for 75 people. Validating once, for example in the library via a parser option or in a memoised selector, would be cheaper.
8. **Old dependency majors:** Fastify 4 (5 is current), React 18 (19 adds `use()` and better Suspense SSR), valibot 0.30 (1.x renames `Output` to `InferOutput`). I kept them to stay within scope.
9. `rm -rf`/`cp` in the build script don't work on Windows. A tiny Node build script (esbuild's JS API) would fix that and remove the double esbuild start-up.

### Caching library

1. **No invalidation, TTL or revalidation.** An entry lives until `wipeCache()`, and on the client that is never. There is also no `refetch()` in the returned object, because that would change the API.
2. **Errors are cached permanently,** so a transient failure isn't retried until reload. A retry on remount or with backoff would be better.
3. **The cache is keyed only by URL.** It assumes a `GET` that returns JSON, with no headers, auth or `AbortSignal`. It also has no size limit.
4. **Serialized errors keep only `message`.** The error class, status code and stack are lost. A typed `HttpError` carrying `status` would be more useful.
5. **`data` is `unknown`.** A generic `useCachingFetch<T>(url, parse?)` would give callers typed, validated data. That changes the API, so it is left as a suggestion.

## Next steps (not done for time)

- **Playwright E2E tests in CI** for the acceptance criteria: request counts on both routes, rendering with JavaScript disabled, and no hydration warnings in the console. I ran these checks by hand while developing.
- Coverage reporting (`@vitest/coverage-v8`) with a threshold on `caching-fetch-library/`.
- Pre-commit hooks (`lint-staged` running Prettier and ESLint on staged files). I skipped these because CI already enforces the same checks and hooks slow down every commit. Worth adding if the team wants feedback earlier.
- A `Dockerfile` (multi-stage: `npm ci` and build, then copy `dist/` onto a slim Node image running as a non-root user) and a `/health` route for orchestrators.
- Security headers (`@fastify/helmet`) and a CSP with a nonce for the inline data script.
- Structured config via environment variables (port, API base URL, mock on/off), validated at start-up.
