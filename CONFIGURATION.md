# Configuration

The single reference for configuring TurboPlan. Every `.env.example` in the repo
documents its own variables in place; this file covers what would otherwise be
repeated across seven of them — which file each service reads, the four
authentication secrets, the smallest setup that boots, the feature-flag matrix,
deployment, and how to read the startup errors.

- [Which file goes where](#which-file-goes-where)
- [The four secrets](#the-four-secrets)
- [Minimum viable local setup](#minimum-viable-local-setup)
- [Feature flags](#feature-flags)
- [Database providers](#database-providers)
- [Signed-out entry point](#signed-out-entry-point)
- [Branding](#branding)
- [Deployment](#deployment)
- [Troubleshooting](#troubleshooting)

Every variable is read through `@wildfires-org/turboplan-env`
(`packages/core/turboplan-env/src/index.ts`) — never `process.env` directly. That
module is the authority on what is required; the tables here mirror it.

## Which file goes where

Copy each `.env.example` to the name in the second column, **in the same
directory**. The names differ per service and are not interchangeable.

| Service | Copy `.env.example` to | Why that name | What it configures |
| --- | --- | --- | --- |
| `apps/turboplan` (web app, :3000) | `.env.local` | Next.js reads it, and `drizzle.config.ts` / `lib/db/db-push.ts` / `lib/db/migrate.ts` load `.env.local` by hardcoded path | The whole UI, NextAuth, and every `db:*` script |
| `apps/server` (Hono API, :3001) | `.env.local` | `pnpm dev` runs on Bun, which auto-loads `.env` **and** `.env.local`; `pnpm start` reads `.env.local` explicitly | All business logic, RBAC, mail, billing, signing |
| `apps/landing-page` (:3002) | `.env.local` | Next.js reads it | Marketing site and the public project catalog |
| `apps/research-agent` (:3003) | `.env.local` | The dev script is `tsx watch --env-file=.env.local` and fails if the file is missing | Optional autonomous research agent |
| `e2e` | `.env` | `pnpm e2e:test` runs `dotenv -e .env`; `e2e/load-env.sh` sources the same file | The entire Playwright suite **and** the three servers it starts |
| `packages/services/turboplan-map-server` | `.env` | Python `load_dotenv()` reads `.env` from the working directory | Optional GIS processing service (:9000) |
| `docker/documenso` | `.env` | `docker compose` reads `.env` next to `docker-compose.yml` | Optional self-hosted signing stack (:3004) |
| `apps/mcp-server` (Workers) | `.dev.vars` — copy from **`.dev.vars.example`** | Runs on Cloudflare Workers; `wrangler dev` reads `.dev.vars` only, and `wrangler.toml` declares no `[vars]` block | MCP tool server for AI agents, authenticated by Personal Access Token |

The MCP server is the one exception to the rule above: it has no
`.env.example`, because a `.env` file would be ignored. Copy
`.dev.vars.example` to `.dev.vars` instead. It also needs no
`JWT_SIGNING_SECRET` or `INTERNAL_API_SECRET` — it authenticates by PAT hash
lookup against the database, so `AUTH_SECRET` and `POSTGRES_URL` must match
the web app or the tokens you mint there will not be found.

Two extra file names exist and are easy to miss:

- `packages/modules/turboplan-billing`'s `sync:stripe` script reads
  **`apps/server/.env`** (not `.env.local`). If you use it, copy the server file
  under that name too.
- `apps/research-agent`'s `deploy:agent` script reads **`.env.deploy`**.

`apps/mcp-server` has no `.env.example`: it runs only on Cloudflare Workers and
takes its configuration from `wrangler.toml` plus `scripts/deploy-mcp.sh`.

`.gitignore` already covers `.env` and `.env.local` everywhere. Never commit
either.

## The four secrets

Authentication is split across four independent secrets so that compromising one
surface does not compromise the others. All four are validated at startup and
throw when missing — there are no fallbacks and no defaults.

Generate **four different values**, one per row:

```bash
openssl rand -base64 32
```

Reusing a single value for all four defeats the entire point of the split: the
value that signs browser session cookies would also be the value that decrypts
stored third-party credentials, so one leak becomes four.

| Secret | What it protects | Services that need it | Must match across services? | Consequence of rotating |
| --- | --- | --- | --- | --- |
| `AUTH_SECRET` | The NextAuth session cookie (JWE) and the analytics email HMAC seed | web app, API server, landing page | **Yes** — byte-identical in all three | Every signed-in user is logged out; historical analytics email hashes stop lining up with new ones |
| `INTERNAL_API_SECRET` | The `X-Internal-Secret` header on the internal magic-link email call | web app, API server | **Yes** — byte-identical in both | None, as long as both sides are updated together. If they drift, login emails are rejected with 401 and nobody can sign in |
| `JWT_SIGNING_SECRET` | HS256 signing and verification of API tokens (the web app mints, the server verifies) | web app, API server | **Yes** — byte-identical in both | All outstanding API tokens become invalid; clients get 401 until they get a fresh token |
| `ENCRYPTION_KEY` | AES-256-GCM encryption of secrets at rest (per-organisation third-party keys) | API server **only** | No — nothing else uses it | **Destructive.** Every already-encrypted value becomes permanently unreadable. There is no recovery path; the affected organisations must re-enter their credentials |

The e2e suite is the one place where a single file supplies all four to every
service at once (`e2e/.env`, exported by `e2e/start-servers.sh`), which is why
they cannot drift there.

Two more shared secrets behave the same way but are not part of the split:
`SERVER_API_KEY` (service-to-service webhook calls into the API) and
`MAP_SERVICE_API_KEY` (API server to the Python map service).

## Minimum viable local setup

This is the shortest honest configuration that boots the whole stack with **no
third-party accounts at all** — no Cloudflare, no Stripe, no Resend, no
OpenRouter. You need only Node 22+, pnpm 10 and a PostgreSQL database.

```bash
pnpm install
pnpm build:packages          # required before any db:* script — they import built packages
cp apps/turboplan/.env.example    apps/turboplan/.env.local
cp apps/server/.env.example       apps/server/.env.local
cp apps/landing-page/.env.example apps/landing-page/.env.local
```

Then set these, and nothing else:

**`apps/turboplan/.env.local`**

```dotenv
POSTGRES_URL=postgresql://user:password@localhost:5432/turboplan
AUTH_SECRET=<openssl rand -base64 32>
INTERNAL_API_SECRET=<a different one>
JWT_SIGNING_SECRET=<a different one>
NEXT_PUBLIC_TURBOPLAN_URL=http://localhost:3000
NEXT_PUBLIC_SERVER_URL=http://localhost:3001
NEXT_PUBLIC_IS_TASKS_PACKAGE_ENABLED=true
NEXT_PUBLIC_IS_MAPS_PACKAGE_ENABLED=false
NEXT_PUBLIC_IS_PROJECT_CONTEXT_PACKAGE_ENABLED=false
NEXT_PUBLIC_IS_RESEARCH_AGENT_INTEGRATION_PACKAGE_ENABLED=false
```

**`apps/server/.env.local`** — the same `POSTGRES_URL`, the same three secrets
byte for byte, plus:

```dotenv
ENCRYPTION_KEY=<a fourth, different one>
TURBOPLAN_URL=http://localhost:3000
ALLOWED_ORIGINS=http://localhost:3000
SERVER_API_KEY=<openssl rand -base64 32>
NODE_ENV=development
IS_TASKS_PACKAGE_ENABLED=true
IS_MAPS_PACKAGE_ENABLED=false
IS_PROJECT_CONTEXT_PACKAGE_ENABLED=false
IS_RESEARCH_AGENT_INTEGRATION_PACKAGE_ENABLED=false
```

> The four flags above are only the **presence-checked** ones — the shortest
> list that boots. Copying `.env.example` instead gives you a fuller default:
> fields, documents, timeline records and project context are also `true` there,
> since none of them need extra configuration. Maps, the research agent, billing
> and signing stay `false` in both, because enabling any of them makes further
> variables required and the API server throws at startup without them.

**`apps/landing-page/.env.local`** — only needed because `pnpm dev` starts it
too:

```dotenv
AUTH_SECRET=<the same AUTH_SECRET as above>
NEXT_PUBLIC_TURBOPLAN_URL=http://localhost:3000
NEXT_PUBLIC_SERVER_URL=http://localhost:3001
NEXT_PUBLIC_LINKEDIN_URL=https://www.linkedin.com
NEXT_PUBLIC_SUPPORT_EMAIL=support@example.test
```

Then:

```bash
cd apps/turboplan && pnpm db:push && cd ../..
pnpm dev
```

### Logging in without an email provider

With no `RESEND_API_KEY` and no `ETHEREAL_USER`/`ETHEREAL_PASS`, mail falls back
to a **no-op provider**: it logs one warning at startup, then every `sendEmail`
returns success without sending anything. The login screen will happily say the
magic link was sent — it was not, and the link is not printed anywhere.

Mint a login link directly against the database instead:

```bash
cd apps/turboplan
pnpm exec tsx --env-file=.env.local ../../e2e/scripts/mint-magic-link.ts you@example.test
```

It prints JSON containing `magicLinkUrl`; open that in a browser. Re-running it
for the same address reuses the same user.

### What is dark in this state

| Area | Status without third-party accounts |
| --- | --- |
| Accounts, organisations, offices, projects, RBAC | Fully working |
| Tasks and milestones | Working (`IS_TASKS_PACKAGE_ENABLED=true`) |
| AI chat, titles, suggestions, artifacts | **Dark.** No `OPENROUTER_API_KEY`, so the first AI call throws and that route returns 500. The rest of the app is unaffected |
| File uploads, project documents, avatars | **Dark.** No R2 credentials, so upload and delete routes return 500 |
| Project cover images | **Dark, silently.** The auto-generation runs in the background and its failure is caught and logged, so project creation still succeeds — just without a cover |
| Rendering existing R2 images | **Dark.** Without `R2_PUBLIC_URL` the `next/image` allowlist rejects them; the page renders with broken images rather than failing |
| Email (magic links, invitations, notifications) | **Dark.** No-op provider — see the section above |
| Billing | Off by feature flag |
| Signing | Off by feature flag |
| Maps | Off by feature flag |
| Research agent | Off by feature flag |
| Analytics (PostHog, GA) and error monitoring (Sentry) | Off — every integration no-ops without its key |

To light up AI, add one key: `OPENROUTER_API_KEY` from
<https://openrouter.ai/keys>, in **both** `apps/turboplan/.env.local` and
`apps/server/.env.local`. That single addition is what most local development
actually needs.

To send every OpenRouter call (chat, titles, image generation, the admin
model list; web, API and MCP) through a
[Cloudflare AI Gateway](https://developers.cloudflare.com/ai-gateway/) for its
logs, caching and spend limits, set `OPENROUTER_BASE_URL` to the gateway's
OpenRouter endpoint,
`https://gateway.ai.cloudflare.com/v1/<account-id>/<gateway>/openrouter/v1`,
on the web app, the API and the MCP server. New gateways are authenticated
(Cloudflare cannot turn that off once it is on), so also set
`CLOUDFLARE_AI_GATEWAY_TOKEN` to a Cloudflare API token with the
**AI Gateway Run** permission; it is sent as `cf-aig-authorization`, next to the
OpenRouter key. Unset, requests go straight to `https://openrouter.ai/api/v1`.
The research agent still calls OpenRouter directly.

## Feature flags

Optional modules are toggled per deployment. Each has two names — the server
reads `IS_<MODULE>_PACKAGE_ENABLED`, the browser bundle reads
`NEXT_PUBLIC_IS_<MODULE>_PACKAGE_ENABLED` — and a module counts as enabled when
**either** name is truthy.

### Truthiness rules

- Only the literal string `"true"` (case-insensitive) enables a module.
  `1`, `yes`, `on` and `enabled` all evaluate to **off**
  (`isEnvValueTruthy` in `packages/core/turboplan-env/src/index.ts`).
- Five flags are additionally **presence-checked at startup**. They must be set
  to *something* — `false` is fine, empty or absent is not — or the app throws
  ``Missing `IS_X_PACKAGE_ENABLED` or `NEXT_PUBLIC_IS_X_PACKAGE_ENABLED` env
  variable`` before serving anything. The other flags simply default to off when
  absent.
- The two names are OR-ed, so a server value of `false` does **not** override a
  `NEXT_PUBLIC_` value of `true`. Set both to the same value, always.

### The matrix

| Module | Flag (`IS_…_PACKAGE_ENABLED`) | Presence-checked? | What enabling it turns on | Extra variables it then requires |
| --- | --- | --- | --- | --- |
| Tasks | `IS_TASKS_PACKAGE_ENABLED` | **Yes** | Tasks, milestones, Gantt view, task routers | — |
| Maps | `IS_MAPS_PACKAGE_ENABLED` | **Yes** | Leaflet maps, GIS file upload | `MAP_SERVICE_API_KEY`, `MAP_SERVICE_URL` (API server throws at startup without them) plus a running map service |
| Project context | `IS_PROJECT_CONTEXT_PACKAGE_ENABLED` | **Yes** | Per-project context entries fed to the AI | — |
| Research agent | `IS_RESEARCH_AGENT_INTEGRATION_PACKAGE_ENABLED` | **Yes** | Launching and polling autonomous research runs | `RESEARCH_AGENT_SERVICE_URL`, `RESEARCH_AGENT_SERVICE_API_KEY` (API server throws at startup without them) plus a running `apps/research-agent` |
| Fields | `IS_FIELDS_PACKAGE_ENABLED` | No | Custom project fields | — |
| Documents | `IS_DOCUMENTS_PACKAGE_ENABLED` | No | PDF/Word upload per project | Working `R2_*` credentials, or every upload returns 500 |
| Timeline records | `IS_TIMELINE_RECORDS_PACKAGE_ENABLED` | No | Project activity log | — |
| Billing | `IS_BILLING_PACKAGE_ENABLED` | No | Stripe plans, checkout (the app and the landing page's `/checkout`, which the pricing buttons open), seat reconciliation, `/setup/plan` | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` (API server throws at startup without them). Optional: `RECONCILE_SECRET`, `LANDING_URL` |
| Signing | `IS_SIGNING_PACKAGE_ENABLED` | No | Documenso signature requests | `DOCUMENSO_API_URL`, `DOCUMENSO_API_KEY`, `DOCUMENSO_WEBHOOK_SECRET` (API server throws at startup without them) plus a running Documenso |

Prices for the billing module are **not** environment variables. They resolve at
runtime from catalog lookup keys in
`packages/modules/turboplan-billing/catalog/pricing.yaml`; create the matching
Stripe objects with
`pnpm --filter @wildfires-org/turboplan-billing sync:stripe -- --apply`.

`IS_BILLING_ENFORCEMENT_ENABLED` (and `NEXT_PUBLIC_IS_BILLING_ENFORCEMENT_ENABLED`)
switches off billing *limits* — the credit hard-stop, the active-project cap and
the seat cap — and seat billing: no extra-seat item is added to Stripe, seat
sync and reconciliation remove existing ones, the invite-time seat notice is
hidden, the checkout price previews (the app's and the landing page's
`/checkout`) show the flat workspace price without a seat breakdown, and
onboarding skips the `/setup/plan` step. Plans, pricing, checkout, the base
subscription and credit metering keep working.
Unlike the module flags it defaults to **on**: only an explicit `false` or `0`
in either name disables it, and it has no effect unless billing itself is
enabled. The API server reads `IS_BILLING_ENFORCEMENT_ENABLED`; the web app and
landing page read `NEXT_PUBLIC_IS_BILLING_ENFORCEMENT_ENABLED`, inlined at build
time, so keep all three in agreement. CI sets every one from the
`FF_IS_BILLING_ENFORCEMENT_ENABLED` repo variable, falling back to `true`.

## Database providers

TurboPlan runs on **PostgreSQL** (the default) or on **Cloudflare D1**
(SQLite). `DB_PROVIDER` picks one for every service — the web app, the API
server, the MCP server and the `db:*` / seed scripts:

| `DB_PROVIDER` | Database | `POSTGRES_URL` |
| --- | --- | --- |
| unset, empty or `postgres` | PostgreSQL through `POSTGRES_URL` (Hyperdrive on Workers) | Required |
| `d1` | Cloudflare D1, or a local SQLite file | Not needed |

Anything else throws ``Invalid `DB_PROVIDER` env variable``.

On D1 the code is the same: one pg-core schema and the same queries. The
`db` every service uses is still a drizzle Postgres database, whose dialect
emits SQLite SQL instead (`packages/core/turboplan-db/src/d1/`). It turns
parameters into `?N`, fills column defaults in on insert, rewrites casts,
`ilike` and `now()`, and builds relational queries with `json_group_array`.
It maps values both ways (booleans, timestamps as ISO-8601 text, json and
arrays as JSON text). The few expressions without a SQLite spelling branch
on the provider at the call site, and the Postgres branch stays as it was.

The D1 database is reached in one of three ways, picked automatically:

| Where the code runs | Transport | Configured by |
| --- | --- | --- |
| A Worker (web, API, MCP) | The D1 binding named **`DB`** | `d1_databases` in the Worker's wrangler config |
| Node or Bun, local | A SQLite file (`node:sqlite`, or `bun:sqlite` under Bun) | `D1_LOCAL_PATH` |
| Node, against a remote D1 database (migrations, seeds, one-off scripts) | The D1 HTTP API | `CLOUDFLARE_ACCOUNT_ID`, `D1_DATABASE_ID`, `CLOUDFLARE_API_TOKEN` (needs D1 edit permission) |

`D1_LOCAL_PATH` wins when it and the HTTP variables are both set. A Node
process with neither throws ``DB_PROVIDER=d1 needs a database: …``.

### Running locally on SQLite

The repo's Node version (22.23+) has `node:sqlite` built in, so there is
nothing to install. In **both**
`apps/turboplan/.env.local` and `apps/server/.env.local`, replace
`POSTGRES_URL` with:

```dotenv
DB_PROVIDER=d1
# Absolute: the web app and the API server run from different directories.
D1_LOCAL_PATH=/absolute/path/to/turboplan.sqlite
```

Then:

```bash
pnpm build:packages
cd apps/turboplan && pnpm db:migrate && cd ../..   # applies src/migrations-d1
pnpm seed:prompts                                  # optional, as on Postgres
pnpm dev
```

`pnpm db:push` is Postgres-only. On D1 it exits and points at `db:migrate`.
The [no-email login](#logging-in-without-an-email-provider) works the same
way: run `mint-magic-link.ts` with the two variables above in its
environment.

### Deploying on D1

Bind the **same** D1 database as `DB` in the web Worker (`apps/turboplan`) and
the API Worker (`apps/server`), and in the MCP Worker if it is deployed. Set
`DB_PROVIDER=d1` as a plain var on each of them:

```jsonc
"d1_databases": [
  {
    "binding": "DB",
    "database_name": "<name>",
    "database_id": "<id>",
    "migrations_dir": "../../packages/core/turboplan-db/src/migrations-d1"
  }
]
```

D1 needs no `POSTGRES_URL` secret and no Hyperdrive config. With
`DB_PROVIDER=d1` both Workers ignore a `HYPERDRIVE` binding, so the existing
one can stay. `scripts/deploy-web.sh` and `scripts/deploy-api.sh` are still
written for Postgres: they require `POSTGRES_URL` (the web script also hands
it to the Miniflare proxy that `opennextjs-cloudflare deploy` starts, which
will not boot a `HYPERDRIVE` binding without a connection string) and do not
pass `DB_PROVIDER` or the `d1_databases` binding. A D1 deployment adds those
itself, or drops the `hyperdrive` block from its wrangler config.

Apply the migrations with either tool. Both record what they applied in
wrangler's `d1_migrations` table, so you can switch between them:

```bash
# From apps/turboplan or apps/server, whose config has the migrations_dir above:
wrangler d1 migrations apply <name> --remote

# Or through the D1 HTTP API, from apps/turboplan:
DB_PROVIDER=d1 CLOUDFLARE_ACCOUNT_ID=… D1_DATABASE_ID=… CLOUDFLARE_API_TOKEN=… pnpm db:migrate
```

The seeds (`pnpm seed:prompts`, `pnpm seed:organizations`) take the same
four variables. As on Postgres, they also read `apps/turboplan/.env.local`.
`seed:organizations` additionally needs its usual
`SYSTEM_USER_EMAIL` and the `R2_*` set, because it copies the seed images into
the bucket. Over the HTTP API every statement is a round trip, so the seeds
take minutes, not seconds.

### Changing the schema

The pg-core schema stays the source of truth. After a schema change, add the
D1 migration next to the Postgres one:

```bash
pnpm --filter @wildfires-org/turboplan-db d1:generate <name>   # writes src/migrations-d1/NNNN_<name>.sql
```

The generator applies the existing D1 migrations to an in-memory database and
compares the result with the schema. It writes what SQLite can do in place:
new tables, columns and indexes, and recreated indexes. A changed or removed
column, key or check needs SQLite's table rebuild (create, copy, drop,
rename). The generator lists those changes and exits non-zero, and you write
that migration by hand. The `d1-migrations` unit test fails while the D1
migrations are out of date with the schema, so CI catches a forgotten one.

### What is different on D1

| Area | On D1 |
| --- | --- |
| Transactions | **Not atomic.** D1 has no interactive transactions, so `db.transaction()` runs its statements one at a time, and a failure part-way keeps the writes before it. `select … for update` and the advisory locks are dropped. D1 runs one write at a time, but two requests can still interleave between a read and the write that depends on it, for example two claims of the same self-service project |
| Maps | **Not supported.** PostGIS has no D1 equivalent: keep `IS_MAPS_PACKAGE_ENABLED` off. Geometry columns exist as TEXT so the schema stays the same |
| Search ranking | No `pg_trgm`. User, organization, office, project and template search matches case-insensitive substrings and ranks exact > prefix > word prefix > anywhere. There is no typo tolerance, and case-insensitivity covers ASCII letters only |
| Indexes | GIN (trigram) and GiST (spatial) indexes are left out; the generated migration lists them |
| Enums | `pgEnum` values are stored as TEXT without a database check (the app validates them), so adding a value needs no D1 migration |
| JSON | `jsonb` is stored as JSON text. An equality on a whole document compares the text, so key order matters: the letterhead grid's compare-and-set always writes and compares `JSON.stringify` output |
| Statement size | D1 binds at most 100 parameters per statement. Above that the values are inlined as literals, and D1's 100 KB statement limit still applies |
| Other modules | Verified with maps, the research agent, billing and signing **off**. Those modules have not been run on D1 |

## Signed-out entry point

By default a signed-out visitor at `/` is sent to `/login`. Building the web
app with `NEXT_PUBLIC_ENTRY_POINT=prompt` shows a prompt page there instead: a
headline, a prompt box that takes PDF and Word attachments, and US Forest
Service example projects that fill the box. Sending opens `/self-service` with
`projectTitle`, `projectDescription`, any `landingUploads` keys and the visit's
`utm_*`/`gclid` parameters, the same hand-off the landing-page prompt uses: the
visitor enters an email, a magic link signs them in, and the new project starts
from the prompt. Every other page still asks signed-out visitors to sign in.

- The value is inlined at build time, so changing it needs a rebuild. Any
  value other than `prompt` keeps the default.
- The copy and examples live in `apps/turboplan/lib/entry-point/content.ts` and
  `usfs-examples.ts`. The header shows the Wildfires wordmark
  (`public/brand/wildfires/wordmark.svg`).
- Attachments use the anonymous presign route (`/api/public/uploads/presign`),
  so they need the API's R2 credentials and a bucket CORS rule for the web app
  origin (see [R2 bucket](#r2-bucket)). Without them a file shows as failed and
  the prompt still goes through.

## Branding

The web app carries the Wildfires.org brand on every build; there is no theme
switch (`NEXT_PUBLIC_BRAND_THEME` is no longer read).

| What | Where |
| --- | --- |
| Display name | `NEXT_PUBLIC_APP_NAME` (page titles, sidebar and auth headers) |
| Logo mark, wordmark, OG card | `apps/turboplan/public/brand/wildfires/` (`logo.png`, `wordmark.svg`, `og-image.jpg`), wired up in `apps/turboplan/lib/brand.ts` |
| Favicon | `apps/turboplan/app/favicon.ico` (16-64px) and `public/brand/wildfires/favicon-32.png` |
| Colors | `apps/turboplan/tailwind.config.ts`: `brand` is the orange scale (accents, focus, links), `brandAlt` the forest greens and cream (surfaces, primary actions); the forest CTA gradient is in `app/globals.css` |
| Type | Söhne over Geist when the font files are present (declared in `apps/turboplan/app/brand-wildfires.css`), Geist otherwise |

The Söhne files are licensed to wildfires.org only and are not in the repo
(`public/brand/wildfires/fonts/` is gitignored). The demo.wildfires.org build
copies them in before building; `tailwind.config.ts` adds Söhne to the font
stack only when they are there, so any other build uses Geist. Never commit
them.

A fork rebrands by replacing the contents of those files at the same paths;
`lib/brand.ts` explains the `merge=ours` setup that keeps its copies on upstream
merges.

## Deployment

Cloudflare Workers is the only supported deployment target.

`.github/workflows/cloudflare-deploy.yml` runs on pushes to `main` and `develop`
and on every pull request. It detects which parts of the tree changed and calls
the matching script in `scripts/`:

| Script | Deploys | Mechanism |
| --- | --- | --- |
| `scripts/deploy-web.sh` | `apps/turboplan` | `@opennextjs/cloudflare` build + deploy |
| `scripts/deploy-landing.sh` | `apps/landing-page` | `@opennextjs/cloudflare` build + deploy |
| `scripts/deploy-api.sh` | `apps/server` | `wrangler deploy` |
| `scripts/deploy-mcp.sh` | `apps/mcp-server` | `wrangler deploy` |
| `scripts/deploy-map.sh` | `packages/services/turboplan-map-server` | Cloudflare Container |
| `scripts/cleanup-preview.sh` | Per-PR preview workers | Invoked by `cloudflare-cleanup.yml` |

Each script takes an environment (`production`, `staging` or `preview`) and, for
previews, a PR number. Non-sensitive values are passed as Worker `--var`s;
secrets go through `wrangler secret bulk`, so they are never printed in logs.

Every script requires `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Beyond
that, see the "Environment variables required" header comment at the top of each
script — it is kept in step with the code.

### Hyperdrive

The API Worker and the web Worker both bind a Cloudflare Hyperdrive config
(binding name `HYPERDRIVE`), which pools and multiplexes Postgres connections at
the edge. The workflow creates or updates one config per environment and passes
its id to the deploy script as `HYPERDRIVE_ID`; the script substitutes it for the
`HYPERDRIVE_ID_PLACEHOLDER` in the app's `wrangler.jsonc`. At runtime both
Workers prefer the Hyperdrive connection string over `POSTGRES_URL` and fall back
to the raw secret when the binding is absent (local dev, or a deploy run without
`HYPERDRIVE_ID`), so `POSTGRES_URL` stays required either way.

### R2 bucket

`R2_PUBLIC_URL` may be a comma-separated list of public base URLs. On the
servers (API, web, MCP) the **first** entry is the write base:
every new object's URL is built on it, and ownership checks, deletes and
landing-upload claims only recognise URLs under it. The other entries are
read-only aliases (for example an older custom domain or the `r2.dev` URL of
the same bucket): URLs under them still count as our storage (logos are
fetched from them, links to them are never handed to a web reader), but they
are owned by no one, so a logo field cannot be set to one and nothing under
one is ever deleted. The web app and landing page also allowlist every entry
for `next/image`.

Letterhead logos copied from a reference document, and the logos of
letterheads edited in the app, are stored as R2 **object keys**
(`letterheads/…` crops, `uploads/<userId>/…` uploads) and read by the API
with its R2 credentials (S3 `GetObject`, ≤ 5 MB, 5 s, only keys under those
two prefixes), never through the public URL — so they keep working when the
bucket goes private. Those reads need the four credential variables
(`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
`R2_BUCKET_NAME`) on the API, not `R2_PUBLIC_URL`: the API uses that only to
build URLs and to map the letterhead editor's upload URL back to its key. The
research agent likewise needs only credentials for the API's bucket (a token
scoped to that bucket with Object Read & Write), no `R2_PUBLIC_URL`. The other logo
fields (office/organization letterhead, banner and footer logos, library
letterheads) still hold public URLs: the API fetches those only from URLs
under one of its bases and drops any other logo, logging `[branding] Image
URL refused …` with the URL's origin (once per URL and process for a host
that is not ours, since organization logos may be external links by design).

Browsers upload straight to R2 through presigned `PUT` URLs, both from the web
app and, without an account, from the landing-page prompt. Two bucket settings
are needed for that:

- **CORS.** The bucket must allow `PUT` with the `Content-Type` header from the
  web app origin and every landing-page origin (custom domain and
  `workers.dev`). Without it every upload fails in the browser as a CORS error.
  The type is signed into the URL, so the `PUT` must send exactly the type it
  was presigned for. Set the rule once in the dashboard, or with
  `wrangler r2 bucket cors set <bucket> --file cors.json`. That command
  replaces the bucket's whole CORS configuration, so include any rules already
  there:

  ```json
  {
    "rules": [
      {
        "allowed": {
          "origins": ["https://app.example.com", "https://example.com"],
          "methods": ["PUT"],
          "headers": ["content-type"]
        },
        "maxAgeSeconds": 3600
      }
    ]
  }
  ```

- **Lifecycle.** Landing-page attachments are staged under `landing-uploads/`
  and moved out when a signup claims them. A rule named
  `expire-landing-uploads` deletes whatever is left after 2 days.
  `scripts/deploy-api.sh` adds it to `R2_BUCKET_NAME` as its last step when no
  rule of that name exists. If a rule of that name exists but is disabled or
  has another prefix or expiry, the script warns and leaves it alone. It also
  only warns when it cannot read the rules or add the rule, for example
  because the API token lacks R2 permission. In that case add the rule by hand:
  `wrangler r2 bucket lifecycle add <bucket> expire-landing-uploads landing-uploads/ --expire-days 2 --force`.
  No R2 jurisdiction is supported: the app talks to the default S3 endpoint.

#### Bucket binding instead of access keys

A Worker can reach the bucket through an R2 binding instead of the S3 API, so
no `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` exist at all. Bind the bucket as
`STORAGE_BUCKET` (`"r2_buckets": [{ "binding": "STORAGE_BUCKET",
"bucket_name": "<bucket>" }]`) on the API and the web app (and the MCP server,
if it runs); each Worker entry registers it with `setStorageBucket` from
`@wildfires-org/turboplan-upload/bucket`. With the binding present:

- Writes, reads, deletes and landing-upload claims go to the binding. Only
  `R2_PUBLIC_URL` is still required; `R2_ACCOUNT_ID`, `R2_BUCKET_NAME` and the
  keys are not read.
- A binding cannot presign, so the presign endpoints return a URL on the API
  instead: `PUT ${SERVER_URL}/api/storage/upload?token=…`, which streams the
  body into the bucket. The token is an HMAC under a key derived from
  `JWT_SIGNING_SECRET` and pins the key, the exact `Content-Type` and the
  length for five minutes, like a presigned URL. The API needs `SERVER_URL`
  (its own public URL). Browser uploads then pass through the API Worker, so
  the bucket needs no CORS rule, and the Worker's request body limit applies
  (100 MB on the Free and Pro plans, 200 MB on Business).
- Reads by the browser still use the bucket's public URL (`R2_PUBLIC_URL`, its
  custom domain or `r2.dev` URL). Keep it on a host outside the auth cookie
  domain: uploaded SVGs are served from it as is.
- Node scripts (the seeds) have no binding and use the S3 API unless they
  register one themselves, e.g. from wrangler's `getPlatformProxy`.

The landing-uploads lifecycle rule is needed either way.

The anonymous presign endpoint (`/api/public/uploads/*`) is rate limited per IP
by the `PUBLIC_UPLOAD_RATE_LIMITER` binding in `apps/server/wrangler.jsonc`
(10 per minute). Off Workers, or if the binding errors, it falls back to a
per-process in-memory limit with the same numbers. Rate-limit namespace ids
are account-wide, so each environment gets its own and previews or staging
never spend production's budget: `scripts/deploy-api.sh` swaps the committed
local id `1010` for `1011` (production), `1012` (staging) or `1013` (all
previews). The MCP server uses `1001`-`1003`.

The anonymous AI endpoints (`/generate-titles`, `/api/public/validate-prompt`,
`/api/public/enhance-prompt`) exist for the landing page's signup form. Without
a landing page (`LANDING_URL` unset on the API) they need a signed-in user. With
one, they are open to anyone, limited to 10 requests per minute per IP in each
Worker isolate, so give the OpenRouter key a credit limit.

### GitHub Actions secrets

Set under **Settings → Secrets and variables → Actions → Secrets**. The deploy
scripts abort with `<NAME> env var is required` when one of the mandatory ones is
missing.

| Secret | Required for | Notes |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | Every deploy | Must belong to the account owning the DNS zone |
| `CLOUDFLARE_ACCOUNT_ID` | Every deploy | |
| `AUTH_SECRET` | web, landing, api, mcp | One value shared by all four |
| `INTERNAL_API_SECRET` | web, api | Same value on both |
| `JWT_SIGNING_SECRET` | web, api | Same value on both |
| `ENCRYPTION_KEY` | api | API only |
| `POSTGRES_URL` | web, api, mcp | |
| `OPENROUTER_API_KEY` | web, api, mcp | |
| `SERVER_API_KEY` | api | |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | web, api, mcp, research agent | Not needed on a Worker with a `STORAGE_BUCKET` binding (see "Bucket binding instead of access keys"). Research agent: optional, with `R2_ACCOUNT_ID` and `R2_BUCKET_NAME` (the API's bucket; no `R2_PUBLIC_URL`) — letterhead logo crops are stored only when all four are set |
| `CLOUDFLARE_AI_GATEWAY_TOKEN` | web, api, mcp | Optional — with `OPENROUTER_BASE_URL`, for an authenticated Cloudflare AI Gateway. The deploy scripts pass both when set; the workflow does not set them yet |
| `MAP_SERVICE_API_KEY` | api, map | Same value on both |
| `RESEND_API_KEY` | api | Optional — no-op mail without it. A `send_email` Worker binding named `SEND_EMAIL` on the API (Cloudflare Email Sending) takes precedence; `RESEND_FROM_EMAIL` is the sender for both |
| `FIRECRAWL_API_KEY` | web | Optional — web search and page reading are chat tools in the Next.js app; the API server never reads it |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | api | Required only when billing is enabled |
| `DOCUMENSO_API_KEY`, `DOCUMENSO_WEBHOOK_SECRET` | api | Required only when signing is enabled; pair with the `DOCUMENSO_API_URL` variable |
| `RESEARCH_AGENT_SERVICE_API_KEY` | api | Required only when the research agent is enabled |
| `SENTRY_AUTH_TOKEN` | web, landing builds | Optional — enables sourcemap upload |
| `NEON_API_KEY` | Preview deploys | Optional — used with the `NEON_PROJECT_ID` variable to create and reset a per-PR database branch |
| `VERCEL_TOKEN` | Build step | Optional — this is the **Turborepo remote cache** token (`TURBO_TOKEN`), not a deploy target |

### GitHub Actions variables

Set under **Settings → Secrets and variables → Actions → Variables**. These are
not secret.

`WORKERS_SUBDOMAIN` (your `<account>.workers.dev` subdomain) is **always
required** — the fallback URLs baked into the client bundles are built from it,
so leaving it unset produces malformed URLs even when you use custom domains.

Custom domains are configured entirely through these variables; no code changes.
Without them, production deploys stay on `workers.dev` hostnames and auth cookies
scope to the workers subdomain.

| Variable | Example | Used for |
| --- | --- | --- |
| `WORKERS_SUBDOMAIN` | `my-account.workers.dev` | Always required — fallback URL construction |
| `PRODUCTION_APP_DOMAIN` | `app.example.com` | Web app route |
| `PRODUCTION_API_DOMAIN` | `api.example.com` | API route |
| `PRODUCTION_LANDING_DOMAIN` | `example.com` | Landing page route |
| `PRODUCTION_MAP_DOMAIN` | `map.example.com` | Map service route |
| `PRODUCTION_MCP_DOMAIN` | `mcp.example.com` | MCP server route |
| `PRODUCTION_COOKIE_DOMAIN` | `.example.com` (leading dot) | Auth cookie scope shared across subdomains |

The DNS zone must already exist in the Cloudflare account the API token belongs
to. Wrangler creates each Custom Domain (DNS record plus certificate) on deploy,
so do **not** pre-create them by hand — a pre-existing attachment conflicts with
the deploy.

The remaining variables mirror the `.env.example` files and are read straight
into the Worker environment: `APP_NAME`, `APP_ENV`, `ADMIN_EMAILS`,
`SUPPORT_EMAIL`, `SYSTEM_USER_EMAIL`, `RESEND_FROM_EMAIL`,
`R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_PUBLIC_URL`, `POSTHOG_API_KEY`,
`NEXT_PUBLIC_POSTHOG_KEY`, `OPENROUTER_MODEL_*`,
`DISABLE_AUTO_PROJECT_IMAGE_GENERATION`, `RESEARCH_AGENT_SERVICE_URL`,
`NEON_PROJECT_ID`, the Sentry `SENTRY_DSN_*` / `SENTRY_ORG` / `SENTRY_PROJECT_*`
set, and the feature flags — which are named `FF_IS_<MODULE>_PACKAGE_ENABLED`
and `FF_USE_EXTERNAL_PROMPTS` in the workflow to keep them out of the runner's
ambient environment.

The research agent deploys from `main` only (`deploy-research-agent`): one Fly
app and one Modal sandbox volume serve every environment. A push that touches
`apps/research-agent/` or a package its Dockerfile copies deploys the Fly app
(after the database migration); one that touches the sandbox runtime
(`src/agent-runtime/`, `workspace/.claude/`) first uploads it to Modal. It
needs, in the `production` environment, the secrets `FLY_API_TOKEN` (`fly
tokens create deploy -a <app>`), `MODAL_TOKEN_ID` and `MODAL_TOKEN_SECRET`,
and the variable `RESEARCH_AGENT_FLY_APP` (the Fly app name; `fly.toml`'s is
a placeholder). The app's runtime secrets, including the optional `R2_*` set
for letterhead logos, stay in Fly (`fly secrets set`).
The deploy succeeds only once the machine passes the `/health` check in
`fly.toml`; a failed check is not rolled back, so redeploy the previous image
(`fly releases --image`, then `fly deploy --image <image>`).
Its own `pnpm deploy` script still deploys by hand.

## Troubleshooting

Every message below is thrown by `packages/core/turboplan-env/src/index.ts` at
startup, except the ones marked otherwise.

| Error | Fix |
| --- | --- |
| ``Missing database URL: set `POSTGRES_URL` or `TEST_POSTGRES_URL` env variable`` | Set `POSTGRES_URL` in the failing service's env file (or set `DB_PROVIDER=d1`). Check you copied to the right filename for that service |
| ``Invalid `DB_PROVIDER` env variable: expected `postgres` or `d1` `` | Leave it unset for Postgres, or set it to `d1`. See [Database providers](#database-providers) |
| ``DB_PROVIDER=d1 needs a database: …`` | Thrown by `@wildfires-org/turboplan-db` in a Node process on D1. Set `D1_LOCAL_PATH`, or the three D1 HTTP API variables |
| ``DB_PROVIDER=d1 needs a `DB` D1 binding`` | Thrown by a Worker entry on its first request. Add the `d1_databases` binding named `DB` to that Worker's wrangler config |
| ``Missing `AUTH_SECRET` env variable`` | Generate one and set it in the web app, API server **and** landing page — byte-identical |
| ``Missing `AUTH_SECRET` env variable (required for session verification)`` | Same value, missing specifically from `apps/landing-page/.env.local` |
| ``Missing `INTERNAL_API_SECRET` env variable`` | Set it in `apps/server/.env.local` |
| ``Missing `INTERNAL_API_SECRET` env variable (required for internal API calls)`` | Set the same value in `apps/turboplan/.env.local` |
| ``Missing `ENCRYPTION_KEY` env variable`` | Set it in `apps/server/.env.local` only. Never change it once data exists |
| ``Missing `JWT_SIGNING_SECRET` env variable`` / ``… (required for API token signing)`` | Set the same value in both `apps/server/.env.local` and `apps/turboplan/.env.local` |
| ``Missing `TURBOPLAN_URL` or `NEXT_PUBLIC_TURBOPLAN_URL` env variable`` | Set `TURBOPLAN_URL` on the server, `NEXT_PUBLIC_TURBOPLAN_URL` in the Next.js apps |
| ``Missing `NEXT_PUBLIC_SERVER_URL` env variable`` | Set it in the web app and the landing page (`http://localhost:3001` locally) |
| ``Missing `NEXT_PUBLIC_LINKEDIN_URL` env variable`` | Landing page only. Any valid URL works; it is validated but not currently rendered |
| ``Missing `ALLOWED_ORIGINS` env variable`` | Set it on the API server (`http://localhost:3000` locally) |
| ``Missing `SERVER_API_KEY` env variable`` | Generate one for the API server |
| ``Missing `IS_<MODULE>_PACKAGE_ENABLED` or `NEXT_PUBLIC_IS_<MODULE>_PACKAGE_ENABLED` env variable`` | One of the four presence-checked flags is absent or empty. Set it explicitly to `true` or `false` — empty does not count |
| ``Missing `MAP_SERVICE_API_KEY` / `MAP_SERVICE_URL` env variable`` | Maps are enabled. Either configure the map service or set the maps flag to `false` on both sides |
| ``Missing `RESEARCH_AGENT_SERVICE_URL` / `RESEARCH_AGENT_SERVICE_API_KEY` env variable`` | The research agent module is enabled. Configure it or set the flag to `false` on both sides |
| ``Missing `DOCUMENSO_API_URL` / `DOCUMENSO_API_KEY` / `DOCUMENSO_WEBHOOK_SECRET` env variable`` | Signing is enabled. Start `docker/documenso` and fill these in, or set the signing flag to `false` |
| ``Missing `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` env variable`` | Billing is enabled. Add test-mode Stripe keys or set the billing flag to `false` on both sides |
| ``Missing `OPENROUTER_API_KEY` env variable`` | Thrown lazily on the first AI call, not at startup — the route returns 500. Add the key to the web app and the API server |
| ``Missing `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET_NAME` / `R2_ACCOUNT_ID` / `R2_PUBLIC_URL` env variable`` | Thrown lazily on the first storage call that needs the variable — the upload or image route returns 500. Uploads, deletes and storage URLs need all five; reading letterhead grid logos by key needs only the four credentials (without them those logos are left out, logged as `[storage] Object read failed`). Configure all five together. With a `STORAGE_BUCKET` binding only `R2_PUBLIC_URL` is read |
| ``Invalid `OPENROUTER_BASE_URL` env variable`` | Thrown on the first AI call. Use the gateway's https base ending in `/openrouter/v1`, without a query, fragment or credentials |
| AI calls fail with `401` and code `2009` | The Cloudflare AI Gateway is authenticated and `CLOUDFLARE_AI_GATEWAY_TOKEN` is unset or lacks the AI Gateway Run permission |
| ``Missing `AGENT_API_KEY` env variable`` | `apps/research-agent` only. Must match `RESEARCH_AGENT_SERVICE_API_KEY` on the API server |
| ``Missing required Modal env variables: …`` | `apps/research-agent` only. Set `MODAL_TOKEN_ID` and `MODAL_TOKEN_SECRET`, or `AGENT_LOCAL=true` for local development |
| ``Missing model provider key: set ANTHROPIC_API_KEY or OPENROUTER_API_KEY.`` | `apps/research-agent` only. Set one of the two, or `AGENT_LOCAL=true` |
| ``E2E tests require NODE_ENV=test, but got …`` | Thrown by `e2e/global-setup.ts`. Set `NODE_ENV=test` in `e2e/.env` |
| ``NEXT_PUBLIC_SUPPORT_EMAIL (or SUPPORT_EMAIL) must be set …`` | Thrown while prerendering the landing page's `/contact` route, so it fails `next build`. Set a real support address |
| `Invalid src prop … hostname is not configured` | `R2_PUBLIC_URL` is unset or was changed without a rebuild. It is baked into `next/image` `remotePatterns` at build time |
| `[Mail] No email provider configured…` (a warning, not an error) | Expected without `RESEND_API_KEY` or Ethereal credentials. Emails are silently dropped — mint magic links directly, see [Minimum viable local setup](#minimum-viable-local-setup) |
| A module-not-found error for `@wildfires-org/turboplan-env` or `…-db` while running `db:push` / `db:migrate` | Run `pnpm build:packages` from the repo root first — the database scripts import the built `dist/` output, which does not exist on a fresh clone |
