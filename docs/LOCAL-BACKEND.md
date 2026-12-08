# Local backend run (no Supabase Auth, no Docker)

How to run the forked API on this VM without a Supabase stack.
Verified 2026-12-08 on the `personal/no-auth` branch. Values below are
placeholders — never paste a real key here.

## What is confirmed working

- API boots with Bun on port 8008 and answers `GET /health` and
  `GET /v1/health` with `{"status":"ok","service":"kortix-api"}`.
- Fixed owner principal is real code, not just a report:
  `apps/api/src/shared/owner.ts` exports
  `OWNER_USER_ID = '00000000-0000-0000-0000-000000000001'`.
- `supabaseAuth` references in `apps/api/src` are 0 (verified by grep).
- `ACCESS_TOKEN` gate is wired (`src/app.ts` mounts it on `/v1/*`).
  Unset token = local-only mode, every request passes.
- Web dev server on port 3000 redirects `/` to `/workspaces/start` (307)
  and the start page returns 200 in under 1s once warm.
  Without a database it renders the real stock error state
  ("We could not open your workspace").

## Why the workspace does not open yet

Every DB-backed route waits on the Postgres pool and hits the 25s request
deadline: `GET /v1/projects` returns
`503 {"error":true,"message":"Request exceeded the 25s server processing deadline"}`.
`POST /v1/projects` also fails (no response within 40s).
The workspace needs a live Postgres; see below.

## Minimum env to boot the API (placeholder values)

```bash
export DATABASE_URL='postgresql://kortix@127.0.0.1:5432/kortix'
export SUPABASE_URL='http://127.0.0.1:54321'
export SUPABASE_SERVICE_ROLE_KEY='<placeholder>'
export SUPABASE_ANON_KEY='<placeholder>'
export API_KEY_SECRET='<placeholder-32-chars-or-more>'
export TUNNEL_SIGNING_SECRET='<placeholder>'
export KORTIX_BILLING_INTERNAL_ENABLED='false'
export KORTIX_SKIP_ENSURE_SCHEMA='1'
export PORT='8008'
export INTERNAL_KORTIX_ENV='dev'
```

First boot without `TUNNEL_SIGNING_SECRET` fails config validation
(tunnel is enabled by default). The committed `apps/api/.env` holds 72
dotenvx-encrypted values and cannot be decrypted here (no `.env.keys`),
so use shell env and `bun --no-env-file` (Bun auto-loads `.env` otherwise).

Boot command (from `apps/api`):

```bash
bun --no-env-file --max-http-header-size=65536 run --hot src/index.ts
```

`/health/ready` stays 503 (`no logged-in read has gone through yet`)
until a database answers; that is expected without Postgres.

## Local Postgres (no Docker on this VM)

Docker is not available, and `apt-get update` crawls (~40 KB/s on the
Ubuntu mirrors), so Postgres 16.4 was built from source:

```bash
# 24.8 MB in ~11 s from ftp.postgresql.org
curl -o postgresql-16.4.tar.bz2 \
  https://ftp.postgresql.org/pub/source/v16.4/postgresql-16.4.tar.bz2
tar --no-same-owner -xjf postgresql-16.4.tar.bz2
cd postgresql-16.4
./configure --prefix=$HOME/workspace/pgsql \
  --without-icu --without-readline --without-libxml \
  --without-libxslt --without-ldap --without-gssapi
make -j2 && make install
```

Postgres refuses to run as root, and `chown` to another uid is not
permitted in this container, so a dedicated user owns the data dir:

```bash
useradd -m -s /bin/bash pguser
chmod o+x /home/hatch /home/hatch/workspace
runuser -u pguser -- mkdir -p ~/workspace/pgsql/data
runuser -u pguser -- ~/workspace/pgsql/bin/initdb \
  -D ~/workspace/pgsql/data -E UTF8 --auth=trust
```

Low-memory config appended to `postgresql.conf`
(`shared_buffers = 64MB`, `max_connections = 20`,
`listen_addresses = '127.0.0.1'`, port 5432):

```bash
runuser -u pguser -- ~/workspace/pgsql/bin/pg_ctl \
  -D ~/workspace/pgsql/data -l ~/workspace/pgsql/logfile start
runuser -u pguser -- ~/workspace/pgsql/bin/psql -h 127.0.0.1 -d postgres \
  -c "CREATE ROLE kortix LOGIN CREATEDB;" \
  -c "CREATE DATABASE kortix OWNER kortix;"
```

Trust auth, no password. Binary install also needs `pg_trgm`
(`make -C contrib/pg_trgm install`); `gen_random_uuid()` is core in PG16.

## Supabase Auth stub (required before migrations)

`packages/db/scripts/migrate.ts bootstrap` waits for `auth.users`
(GoTrue) and times out without Supabase. Plain `migrate up` does not
wait, but the baseline migration references `auth.users`,
`auth.uid()`, `auth.role()` and `basejump.account_user`, so create a
minimal stub first (as the `kortix` DB superuser):

```sql
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE auth.users (
  id uuid PRIMARY KEY,
  email text,
  encrypted_password text,
  email_confirmed_at timestamptz,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  raw_user_meta_data jsonb,
  raw_app_meta_data jsonb,
  is_super_admin boolean DEFAULT false
);
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
CREATE OR REPLACE FUNCTION auth.role() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT 'authenticated'::text $$;
```

Then apply `packages/db/drizzle/0000_bootstrap.sql` (skipping the
`pg_net` / `pg_cron` extensions — Supabase-only, unavailable here) and
run the 754 migrations:

```bash
cd packages/db
DATABASE_URL='postgresql://kortix@127.0.0.1:5432/kortix' \
  bun scripts/migrate.ts up
```

## Fixed 2026-12-08 (uncommitted): migration no longer waits for GoTrue

`packages/db/scripts/migrate.ts` `selfHostBootstrapIfFresh` used to poll
120s for `auth.users` (GoTrue) and abort. The no-auth fork has no GoTrue,
so it now provisions the minimal stub itself (`ensureNoAuthStub`: roles
anon/authenticated/service_role, `auth` schema, `auth.users` table,
`auth.uid()`/`auth.role()`, grants) when `auth.users` is absent, and skips
bootstrap statements that fail with `extension ... is not available`
(`pg_net`, `pg_cron` — Supabase-only). On a managed Supabase DB the stub
is skipped because `auth.users` already exists.

Local Postgres extras needed for the 754 migrations:

- `pgcrypto` must link libcrypto: the stock build drops the dependency
  (`pg_config --libs` has no `-lcrypto`). Rebuild with
  `make -C contrib/pgcrypto install SHLIB_LINK="-lcrypto -lz"`, then
  `CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto WITH SCHEMA extensions;`
  (migrations call `extensions.digest(...)`).
- `uuid-ossp` needs the OSSP C library (not installed). A SQL stub
  extension is installed instead
  (`share/extension/uuid-ossp.control` + `uuid-ossp--1.1.sql`, trusted):
  RFC 4122 `uuid_generate_v5` via `extensions.digest`, verified
  byte-identical to Python's `uuid.uuid5` on the RFC test vector.
  Also `GRANT USAGE ON SCHEMA extensions TO kortix, ...`.
- `pg_trgm` was built from contrib (`make -C contrib/pg_trgm install`).

Verification after the fix (API process NOT restarted — its
`DATABASE_URL` already points at the live local Postgres):

- `bun scripts/migrate.ts bootstrap` → `MIGRATE_EXIT:0`, status
  "Up to date — no pending migrations", 341 tables in `kortix` schema.
- `GET /v1/accounts` → 200 `[]` (0.016s), `GET /v1/projects` → 200 `[]`,
  `GET /health/ready` → 200 `{"status":"ok"}`.
- API-log `42P01` count frozen (no new undefined-table errors).

## Fixed 2026-12-08: owner account + default workspace seed

The owner-anchor in `20261208095921000_consolidate_users_to_owner.sql`
never landed on a fresh local database: it uses
`create temp table _owner_anchor ... on commit drop`, and the migration
runner executes `.sql` files statement-by-statement in autocommit, so
the temp table is dropped the moment `CREATE` commits and the later
inserts fail with `relation "_owner_anchor" does not exist` (reproduced
with psql; accounts stayed empty after a `MIGRATE_EXIT:0` bootstrap).
Without an account, `POST /v1/projects/provision` answers
`409 {"code":"no_workspace"}`.

The anchor was seeded directly (account `00000000-...-0001` / `Owner`,
super-admin membership, system `owner` role assignment — without the
role row `GET /v1/projects` answers
`403 "You do not have access to this workspace"`), plus a default
project `My Workspace` (`repo_url ''`, no repository). A repair
migration `20261208140000000_seed_owner_workspace.sql` repeats the same
seeding with no temp table, idempotently (`NOT EXISTS` guards), so a
fresh bootstrap lands in the working state; it applied clean with
`migrate up` (`MIGRATE_EXIT:0`, still 1 account / 1 active project).

The web's create endpoint cannot be used here instead:
`POST /v1/projects/provision` answers
`503 "Managed git provider \"github\" is not configured on this server"`.
The config-volume fallback needs `PLATINUM_API_KEY` (the
`config_volume` flag's `available()` requires it), which is unset.

Verification after the seed (API process NOT restarted):

- `GET /v1/accounts` → 200, one account (`account_role: "owner"`,
  `is_primary_owner: true`).
- `GET /v1/projects` → 200, one project (`My Workspace`, status
  `active`, `effective_project_role: "manager"`).
- `GET /v1/workspaces?includeInactive=true` → 200, same project.
- `GET /v1/workspaces/<id>` → 200.

## Restart after a runtime reset (Postgres + API)

A VM/runtime restart wipes the `pguser` system account and stops both
servers. The data dir survives (`~/workspace/pgsql/data`). Recovery:

```bash
# pguser is gone after the reset; recreate it (uid 1000 owns the data dir)
useradd -u 1000 -M -s /usr/sbin/nologin pguser
# /home/hatch is 2770 root-only after the reset; pguser must traverse it
chmod o+x /home/hatch
runuser -u pguser -- ~/workspace/pgsql/bin/pg_ctl \
  -D ~/workspace/pgsql/data -l ~/workspace/pgsql/logfile start
runuser -u pguser -- ~/workspace/pgsql/bin/psql -h 127.0.0.1 -p 5432 \
  -d kortix -U kortix -t -c "SELECT count(*) FROM kortix.projects;"
# expect 1
```

Then restart the API with the env in "Minimum env" above (same
`bun --no-env-file` command, log appended to
`~/workspace/companyos-api.log`). Check `ss -ltnp` first: a Bun process
can survive the reset still holding port 8008 — do not start a second
one; kill only a duplicate you started yourself. Verify
`GET /health` and `GET /v1/accounts` return 200. The web server on
port 3000 is restarted separately; after a cold restart its first
compile takes minutes (first `/workspaces/start` took 355s once), and
a wedged compile shows as "Compiling instrumentation ..." with no
response even to static chunks — that state needs a web restart, not
an API fix.

## Start screen diagnosis (open)

`/workspaces/start` is a redirect door, not a page: it reads the
workspace list (`useProjectSelectorData` → `GET /v1/workspaces`, falling
back to `GET /v1/accounts` + `GET /v1/projects` per account) and
`router.replace()`s to `/workspaces/<id>` for a single active workspace.
The error text "We could not open your workspace" renders only when
`accountsQuery.isError || allListsFailed`.

Measured (Playwright, headless Chromium on this VM):

- The API answers 200 for every read the door needs
  (`/v1/workspaces`, `/v1/accounts`, `/v1/projects`,
  `/v1/access/branding`).
- The client code path is sound: the fork's `useAuth()` always returns
  the fixed owner (`lib/owner.ts`, id `00000000-...-0001`), so the
  identity gates (`enabled: !!userId`) pass, and `decideDoor` returns
  `open` for one active workspace.
- But the start page sat on "Opening your workspace" for 20s / 120s /
  9min probes and issued NO request to the API in that time (the only
  API hit in the 9min window was one server-side `/v1/access/branding`).
  No page error, no failed request — the client JS loads (74 scripts)
  but the queries never fire before the probe window ends.
- The dev server is the bottleneck: first-compile times of 355s–5.9min
  were measured, and after the 2026-12-08 reset it wedged on
  "Compiling instrumentation ..." for 10+ minutes, answering nothing
  (even static chunks time out). The error the user saw dates from
  when the API/DB was down (queries failed after retries); the current
  stall is the dev server not delivering/hydrating the page in time.

Not yet proven: a browser run that watches the start page until the
redirect to `/workspaces/<id>` completes and the chat composer renders.
That needs a healthy web dev server first. The workspace page itself
also polls the project config from git (`ls-remote` + `clone` every
2min in the API log) against the empty `repo_url` — whether that read
fails the workspace open is unverified.

## Still not done

- The running API still uses placeholder secrets for Supabase keys
  (harmless locally — Supabase is never contacted in the owner flow).
- Session creation still needs a sandbox: `PLATINUM_API_KEY` is unset,
  so even with a database, provisioning a session will fail at the
  sandbox step. Chat end-to-end (chat → sandbox → PR) is unverified.
- No OpenShift deploy was done; live `enuehak-dev` was not touched.
