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

## Still not done

- `pgcrypto` does not load: the built `pgcrypto.so` has no `DT_NEEDED`
  entry for libcrypto, so `CREATE EXTENSION pgcrypto` fails with
  `undefined symbol: EVP_cast5_cbc`. Migrations use
  `extensions.digest(...)`, so this blocks `migrate up`.
  Likely fix: rebuild the extension with an explicit libcrypto link.
- Migrations (754 files) are not applied yet.
- The running API still uses the dead placeholder `DATABASE_URL`;
  restart it with the real URL after migrations apply.
- Session creation also needs a sandbox: `PLATINUM_API_KEY` is unset,
  so even with a database, provisioning a session will fail at the
  sandbox step. Chat end-to-end (chat → sandbox → PR) is unverified.
- No OpenShift deploy was done; live `enuehak-dev` was not touched.
