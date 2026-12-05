# Growly

A self-hosted Instagram growth platform. Users connect an Instagram account,
pick growth settings and targets, and a Python worker runs
[InstaPy](https://github.com/InstaPy/InstaPy) on their behalf and streams the
activity back to a dashboard.

Three parts:

| Part | What it is |
| --- | --- |
| **User panel** | Sign up, connect an account, tune growth settings, manage targets, watch analytics and activity logs. |
| **Admin panel** | Manage users, accounts, jobs, and global service settings. |
| **Automation worker** | A Python process that claims jobs and drives InstaPy (`worker/`). |

## Stack

- **Web**: [TanStack Start](https://tanstack.com/start) (React 19, Vite, Tailwind v4, TypeScript)
- **Data + Auth**: a local Postgres (embedded, no server install needed) with [Drizzle ORM](https://orm.drizzle.team); accounts and sessions are handled in-app
- **Queue**: the Postgres `jobs` table using `SELECT … FOR UPDATE SKIP LOCKED` — no Redis, no cron
- **Worker**: Python + [InstaPy](https://github.com/InstaPy/InstaPy) in headless Firefox

## How it fits together

```
browser ─► TanStack Start server fns ─► Postgres (local)
                    │                        ▲
                    │ enqueue job            │ claim / progress / events
                    ▼                        │
              jobs table ──────────────────► worker (python -m worker)
                                             └─► InstaPy ─► Instagram
```

The browser never holds Instagram credentials in a usable form. Passwords are
encrypted with AES-256-GCM (`src/lib/crypto.server.ts`) and decrypted only inside
the worker (`worker/crypto.py`), which shares the wire format
`v1.<iv>.<ciphertext>.<tag>` (unpadded base64url).

## Repository layout

```
src/
  db/            Drizzle schema, types, lazy connection
  lib/           env, crypto, auth (sessions/passwords), middleware
  server/        server-only services (accounts, settings, targets, jobs, …)
  functions/     createServerFn RPC wrappers used by routes
  routes/        file-based routes (user panel, admin panel, worker API)
  components/    UI primitives, charts, app shell
scripts/         local Postgres launcher (scripts/pg-local.mjs)
worker/          Python InstaPy worker (see worker/README.md)
instapy-00/      vendored InstaPy checkout
.githooks/       secret-scan pre-commit
```

## Quickstart (local)

Prerequisites: Node 22+, Python 3.11+, Firefox + geckodriver. No database
server to install — `db:setup` starts a self-contained Postgres.

```bash
# 1. Web app
cp .env.example .env          # fill in the two secrets (and your admin email)
npm install
npm run db:setup              # starts local Postgres + creates the tables
npm run dev                   # http://localhost:3000

# 2. Worker (second terminal)
npm run worker:install        # creates .venv and installs InstaPy + worker deps
npm run worker                # polls the app and runs queued jobs
```

Nothing runs until the worker is up: jobs simply sit in **Queued**. The
account page shows a banner when jobs are waiting and no worker is online.

Sign up, then add an account under **Accounts**. Emails listed in `ADMIN_EMAILS`
are promoted to admin on signup.

Stop the database with `npm run db:local:stop`; start it again with
`npm run db:local:start`.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Dev server on :3000 |
| `npm run build` | Production build into `.output/` |
| `npm start` | Run the built server |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run check` | Biome lint + format check |
| `npm run db:setup` | Start local Postgres + push the schema |
| `npm run db:local:start` / `db:local:stop` | Start / stop the local Postgres cluster |
| `npm run db:ui` | Browser UI for the database at http://localhost:4984 |
| `npm run db:sql` | Terminal SQL console (no `psql` needed) |
| `npm run worker:install` | Create `.venv` and install the worker's Python deps |
| `npm run worker` | Run the automation worker (claims queued jobs) |
| `npm run db:generate` / `db:migrate` | Versioned migrations |

`npm start` loads `.env` automatically (`--env-file-if-exists=.env`). If you
deploy with environment variables instead, you can omit the file; existing
variables are not overridden.

## Environment

All variables are documented in [`.env.example`](./.env.example). The essentials:

| Variable | Used by | Notes |
| --- | --- | --- |
| `DATABASE_URL` | web | local Postgres connection string |
| `CREDENTIALS_ENCRYPTION_KEY` | web + worker | base64 of 32 random bytes |
| `WORKER_API_TOKEN` | web + worker | bearer token for `/api/worker/*` |
| `APP_ORIGIN` | web + worker | public origin / worker API base |
| `ADMIN_EMAILS` | web | comma-separated bootstrap admins |

## Documentation

- [`worker/README.md`](./worker/README.md) — the automation worker

## License

InstaPy is GPL-3.0; the vendored checkout in `instapy-00/` keeps its license.
Automating Instagram can violate Instagram's Terms of Service — use at your own
risk and respect rate limits.
