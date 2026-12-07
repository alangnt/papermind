# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

Package manager is **bun** (`bun.lock` is committed); npm scripts work equally.

```bash
bun install
bun run dev        # next dev --turbopack, http://localhost:3000
bun run build
bun run format     # prettier --write .
bun run knip       # dead-code / unused-dependency check
bun run test       # vitest run — everything, needs MONGODB_URI
bun run test:unit  # everything except *.db.test.ts — no network
bun run test:watch # vitest
```

The husky `pre-commit` hook runs `bun run lint` then `bun run test:unit`, so a commit never depends on the network. Run `bun run test` yourself, or in CI, for the full set.

Requires `.env.local` with: `WEBSITE_URL`, `MONGODB_URI`, `MONGODB_NAME`, `SECRET_KEY`, `ALGORITHM`, `ACCESS_TOKEN_EXPIRE_MINUTES`, `REFRESH_SECRET_KEY`, `REFRESH_ALGORITHM`, `REFRESH_TOKEN_EXPIRE_MINUTES`, `POSTMARK_SERVER_TOKEN`, `GROQ_API_KEY`.

## Architecture

Next.js 16 App Router, React 19, Tailwind v4 (CSS-first via `@tailwindcss/postcss`, no `tailwind.config`), MongoDB driver directly (no ORM). Path alias `@/*` → repo root. shadcn/new-york conventions are configured in [components.json](components.json) but components here are hand-written.

The UI is essentially **one client component**: [app/page.tsx](app/page.tsx) holds all search state, both display modes (`SystemType`: `'classic'` list vs `'swipe'` deck driven by `motion`), auth panel visibility, and pagination. [app/profile/page.tsx](app/profile/page.tsx) manages saved articles. Server Components are barely used — treat `app/page.tsx` as the app's state machine.

### Search flow

A search is two hops, both from the client:

1. `POST /api/askAi` — Groq (`openai/gpt-oss-120b` via Vercel AI SDK `generateText`) distills the natural-language query into a ≤3-word keyword.
2. `POST /api/get_documents` — that keyword goes to the arXiv Atom API via [lib/arxiv.ts](lib/arxiv.ts) (xml2js parsing), rate-limited per IP.

**Vector search is not implemented.** It is still the headline goal — see the Roadmap in [README.md](README.md), which holds the intended MongoDB `$vectorSearch` aggregation. Two stub routes used to return 501 for it; they were removed rather than shipped as dead public endpoints, and are recoverable from git history.

### Auth

Custom JWT + cookie auth, no auth library:

- [lib/auth.ts](lib/auth.ts) — bcrypt hashing, access/refresh token signing & verification. Tokens carry `{ sub: username, type: 'access' | 'refresh' }`; the `type` claim is checked on verify so tokens aren't interchangeable. `sub` is the **username**, not the `_id`.
- [lib/cookies.ts](lib/cookies.ts) — `httpOnly` cookies `access_token` (30 min) / `refresh_token` (30 days), `SameSite=Lax`, `Secure` only in production.
- [lib/middleware.ts](lib/middleware.ts) — `withAuth(handler)` HOF wrapping route exports; reads the cookie (falling back to `Authorization: Bearer`), verifies, loads the `User` from Mongo, and passes it as `context.user`. **Not** Next.js middleware despite the filename.
- [proxy.ts](proxy.ts) — this _is_ the Next.js middleware (renamed to `proxy.ts` in Next 16). Sets CSP and security headers only; no auth logic.
- [lib/api.ts](lib/api.ts) — client-side `apiFetch`: always `credentials: 'include'`, and on a 401 does a single de-duplicated `POST /api/auth/refresh` then retries. Client code should use `apiFetch`, not bare `fetch`, for anything authenticated.

Password reset writes a token doc to the `reset_tokens` collection and mails the link via Postmark.

### MongoDB

[lib/mongodb.ts](lib/mongodb.ts) exposes only `getCollection<T>(name, dbName?)`. The client promise is cached on `globalThis` in development to survive HMR. Note the default database name is hardcoded to `'Astra'` (the `MONGODB_NAME` env var is not read by this module). Collections in use: `users`, `reset_tokens`, `documents` (documents only in the disabled embedding routes). Saved articles are embedded in the user document as `saved_articles`, rewritten wholesale on save/delete.

### Types

[types/models.ts](types/models.ts) is the single source of truth for `Document` and `User`. The client-side files derive from it rather than restating it: [types/documents.d.ts](types/documents.d.ts) re-exports `Document` unchanged (plus `SearchType`/`SystemType`), and [types/users.d.ts](types/users.d.ts) defines `BaseUser` as a `Pick` of `User` with `_id` narrowed to `string`, since the route stringifies the ObjectId on the way out.

Import from `@/types/documents` and `@/types/users` in client components, `@/types/models` on the server — they resolve to the same types, so the split is only about which file reads naturally where. `Document` fields other than `id`, `title`, `summary`, `authors` and `published` are optional because arXiv genuinely omits them; do not re-add a variant that marks them required.

### Rate limiting

[lib/ratelimit.ts](lib/ratelimit.ts) is a single in-process `Map` with a sliding window and per-operation helpers (`checkSignInRateLimit`, `checkSearchRateLimit`, …). It does not survive restarts and is per-instance, so it provides no guarantee on serverless/multi-instance deploys.

## Testing

**Add or update tests whenever you change behaviour.** New rules, permission changes, parsing, expiry, and anything with a state machine all need covering; a bug fix needs a test that fails without the fix. Tests live in [tests/](tests/) — Vitest, configured in [vitest.config.mts](vitest.config.mts).

- **Name a suite `*.db.test.ts` if it touches MongoDB.** Those run against a scratch database (`papermind_test`) on the same cluster, wiped before and after by [tests/globalSetup.ts](tests/globalSetup.ts). The config leaves them uncollected when `MONGODB_URI` is absent — necessary because [lib/mongodb.ts](lib/mongodb.ts) throws at _import_, so a `describe.skipIf` inside the file is too late. `test:unit` runs with `--mode unit`, which does the same _and_ withholds `MONGODB_URI` from `globalSetup` and the workers, so it stays offline even when `.env.local` has credentials; [tests/vitestConfig.test.ts](tests/vitestConfig.test.ts) covers this.
- **Do not mock MongoDB.** Most bugs found here were driver semantics — `matchedCount` vs `modifiedCount`, `$or` filters, `$size` guards, `arrayFilters` — and a mock passes all of them. Put the conditions in the update filter and assert against a real server.
- **The scratch database name is hardcoded in the config**, not read from the environment, and [tests/globalSetup.ts](tests/globalSetup.ts) refuses to run if it ever resolves to the application database. Do not make it configurable.
- `test.env` reaches the test workers but not `globalSetup`; the config sets `process.env` as well for that reason.
- Prefer testing `lib/` directly over route handlers — the rules live there, and the routes are thin translations to status codes.

## Conventions

Prettier config: single quotes, semicolons, `printWidth: 100`, 2-space tabs. Run `bun run format` before committing — files under `app/api/` and `lib/` are visibly not yet formatted to it, so limit reformatting to files you're already touching.

Route handlers consistently wrap bodies in try/catch, `console.error` the failure, and return `NextResponse.json({ error }, { status })` — mirror that shape. Error messages for auth are deliberately generic ("Incorrect username or password") and sign-in hashes a dummy password for unknown users to keep timing constant; preserve both.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
