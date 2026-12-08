#!/usr/bin/env bun
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
/**
 * Thin adapter around node-pg-migrate's programmatic `runner()`.
 *
 * Why not the node-pg-migrate CLI directly? Our deploy runtime is bun-only
 * (oven/bun:slim, no node binary), and the CLI bin does optional `tryImport()`s
 * (dotenv/config/ts-node/…) that bun's resolver rejects differently than node's.
 * The library `runner()` has none of that — it's the same battle-tested engine
 * the CLI wraps. ALL migration logic (advisory lock, the pgmigrations tracking
 * table, per-migration transactions, fake) is node-pg-migrate's. `status` is
 * the exception: it reads the ledger itself (migration-status.ts), because the
 * runner's `dryRun` is not read-only.
 *
 *   bun scripts/migrate.ts up                 apply pending
 *   bun scripts/migrate.ts status             list pending; read-only (never the runner)
 *   bun scripts/migrate.ts down [--count=N]   roll back N (default 1)
 *   bun scripts/migrate.ts fake               mark pending as applied without running (baseline)
 *   bun scripts/migrate.ts bootstrap          fresh-DB: install non-kortix prereqs, then `up`
 *   bun scripts/migrate.ts local-up           loopback-only; tolerate cross-worktree ledger order
 *   bun scripts/migrate.ts preview-up         preview-only; tolerate persistent branch ledger order
 *
 * DB URL: $DATABASE_URL, or --target=<env> (reads <ENV>_DB_URL / DATABASE_URL
 * from apps/api/.env so secrets never go through the shell).
 */
import pg from 'pg';
import { runner } from 'node-pg-migrate';
import { LEDGER_TABLE, ledgerExists } from './migration-ledger';
import { SUPABASE_ROOT_CAS } from '../src/supabase-ca';
import { requiresTls, verifiedSupabaseUrl } from '../src/tls';
import { withClient } from '../src/with-client';
import { repairLocalAuditV2Ledger } from './local-audit-v2-ledger-repair';
import { repairEarlyAppliedMigrations } from './early-applied-migration-repair';
import { dropLocalInvalidIndexes } from './local-invalid-index-repair';
import {
  migrationLedgerRepairConnectorName,
  repairMigrationLedger,
} from './migration-ledger-repair';
import { withMigrationRetry } from './migration-retry';
import { materializeMigrationRuntimeDirectory } from './migration-runtime-overrides';
import { readMigrationStatus } from './migration-status';
import { RUNNER_TRANSACTION_MODE, migrationBootstrapsPrerequisites, migrationCheckOrder } from './migration-target';

const MIGRATIONS_DIR = join(import.meta.dir, '..', 'migrations');
const BOOTSTRAP_SQL = join(import.meta.dir, '..', 'drizzle', '0000_bootstrap.sql');
const DOTENV = join(import.meta.dir, '..', '..', '..', 'apps', 'api', '.env');

function readEnvKey(path: string, key: string): string | null {
  if (!existsSync(path)) return null;
  for (const raw of readFileSync(path, 'utf-8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || !line.startsWith(`${key}=`)) continue;
    let v = line.slice(key.length + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))
      v = v.slice(1, -1);
    return v;
  }
  return null;
}

function resolveUrl(argv: string[]): string {
  const target = argv.find((a) => a.startsWith('--target='))?.slice('--target='.length);
  if (target) {
    const key =
      target.toUpperCase() === 'LOCAL' ? 'DATABASE_URL' : `${target.toUpperCase()}_DB_URL`;
    const v = readEnvKey(DOTENV, key);
    if (!v) {
      console.error(`--target=${target}: ${key} not set in apps/api/.env`);
      process.exit(1);
    }
    if (v.startsWith('encrypted:')) {
      console.error(
        `--target=${target}: ${key} in apps/api/.env is dotenvx-encrypted. ` +
          'Pass the decrypted URL as $DATABASE_URL instead (packages/db/MIGRATIONS.md, "Commands").',
      );
      process.exit(1);
    }
    return v;
  }
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  console.error('No DB URL. Set $DATABASE_URL or pass --target=<env>.');
  process.exit(1);
}

const fmtUrl = (u: string) => {
  try {
    const x = new URL(u);
    if (x.password) x.password = '***';
    return x.toString();
  } catch {
    return u.replace(/:[^:@/]+@/, ':***@');
  }
};

/**
 * Self-heal the one-time transition to the baseline migration system on an
 * environment whose schema PREDATES it. The baseline migration recreates the
 * entire managed schema, so running it against a DB that already has that schema
 * fails (e.g. `CREATE TYPE … AS ENUM` → duplicate_object 42710). Its header
 * documents the contract: on existing environments it must be "marked-applied
 * without running". This detects that case and fakes ONLY the baseline (the
 * oldest pending migration) so the real `up` that follows applies just the
 * genuinely-new migrations. A fresh DB has no schema → no-op → `up` creates it.
 *
 * Trigger is conservative: the managed schema sentinel (`kortix.accounts`) is
 * present AND the tracking table has no rows yet (never baselined). After the
 * fake records the baseline, this never fires again.
 */
async function autoBaselineIfNeeded(base: Record<string, unknown>, databaseUrl: string): Promise<void> {
  await withClient(databaseUrl, async (client) => {
    const { rows: [schema] } = await client.query<{ exists: boolean }>(
      "select to_regclass('kortix.accounts') is not null as exists",
    );
    if (!schema?.exists) return; // fresh DB → let `up` run the baseline for real

    if (await ledgerExists(client)) {
      const { rows: [{ n }] } = await client.query<{ n: number }>(
        `select count(*)::int as n from ${LEDGER_TABLE}`,
      );
      if (n > 0) return; // already tracked (baseline recorded) → normal `up`
    }

    console.log('[migrate] existing managed schema with an empty migration ledger → faking the baseline (mark-applied, not run).');
    await runner({ ...(base as any), direction: 'up', count: 1, fake: true });
  });
}

/**
 * No-auth fork: provision the minimal Supabase Auth stub a fresh database
 * needs for the bootstrap + baseline to run. Upstream waits up to 120s for
 * GoTrue to create auth.users; this fork has no GoTrue, so that wait always
 * times out and the whole migration aborts with an empty kortix schema.
 *
 * Only provisions when auth.users is absent — on a managed Supabase database
 * GoTrue owns the auth schema and this is a no-op. The stub holds no data:
 * the fork authenticates as one fixed owner, never via auth.users. The
 * baseline's FKs to auth.users(id) and its auth.uid()/auth.role() RLS
 * policies only need the objects to exist (later migrations rewrite the
 * policies to the owner principal).
 *
 * Idempotent: every statement is IF NOT EXISTS / OR REPLACE, and role
 * creation tolerates a migrating user without CREATEROLE (the operator can
 * pre-create anon/authenticated/service_role instead).
 */
async function ensureNoAuthStub(client: pg.Client): Promise<void> {
  const { rows: [r] } = await client.query<{ ok: boolean }>(
    "select to_regclass('auth.users') is not null as ok",
  );
  if (r?.ok) return; // GoTrue (or an earlier stub) already owns auth.users.

  console.log('[migrate] no GoTrue found — provisioning the no-auth stub (auth.users + uid()/role()).');
  for (const role of ['anon', 'authenticated', 'service_role']) {
    try {
      await client.query(`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
          CREATE ROLE ${role} NOLOGIN;
        END IF;
      END $$;`);
    } catch (err) {
      console.warn(`[migrate] could not create role ${role} (${(err as Error)?.message ?? err}) — pre-create it manually if the bootstrap needs it.`);
    }
  }
  await client.query('CREATE SCHEMA IF NOT EXISTS auth');
  await client.query(`CREATE TABLE IF NOT EXISTS auth.users (
    id uuid PRIMARY KEY,
    email text,
    encrypted_password text,
    email_confirmed_at timestamptz,
    created_at timestamptz DEFAULT now(),
    updated_at timestamptz DEFAULT now(),
    raw_user_meta_data jsonb,
    raw_app_meta_data jsonb,
    is_super_admin boolean DEFAULT false
  )`);
  await client.query(`CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$`);
  await client.query(`CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'authenticated'::text $$`);
  // The bootstrap and baseline resolve auth.* objects; the migrating user
  // needs USAGE on the schema even when it did not create it.
  const { rows: [me] } = await client.query<{ user: string }>('SELECT current_user AS user');
  if (me?.user) {
    await client.query(`GRANT USAGE ON SCHEMA auth TO "${me.user}"`);
    // The bootstrap installs a trigger ON auth.users, which needs TRIGGER
    // privilege on the table. The stub table may pre-date this fork (created
    // by another owner), so grant explicitly instead of relying on ownership.
    await client.query(`GRANT ALL ON TABLE auth.users TO "${me.user}"`);
  }
  for (const role of ['anon', 'authenticated', 'service_role']) {
    try {
      await client.query(`GRANT USAGE ON SCHEMA auth TO ${role}`);
      await client.query(`GRANT ALL ON TABLE auth.users TO ${role}`);
    } catch {
      // Role may not exist when CREATEROLE was unavailable; the bootstrap
      // GRANTs below will fail loudly if the role is actually needed.
    }
  }
}

/**
 * Self-host only: install the NON-kortix prerequisites (public credit RPCs,
 * the welcome-email webhook trigger, storage buckets, and a minimal
 * basejump.account_user STUB the baseline's RLS policies still reference —
 * see 0000_bootstrap.sql) on a FRESH database, BEFORE the kortix baseline
 * migration runs. Without the stub the very first `up` fails with
 * `relation "basejump.account_user" does not exist`.
 *
 * Deployed cloud/dev databases already have these objects (provided by the
 * platform / historical migrations now archived), so this is gated on a FRESH
 * database: basejump ABSENT and the managed schema (`kortix.accounts`) ABSENT.
 * It is a no-op on every provisioned DB and idempotent on re-run. The second
 * check matters since the legacy schemas are dropped
 * (20261112124223964_drop_legacy_suna_schemas): a migrated database without
 * basejump must not get the bootstrap again.
 *
 * Sequencing: the bootstrap installs a trigger ON auth.users (welcome email),
 * so it must run AFTER Supabase Auth (GoTrue) has created the auth schema. We
 * poll for auth.users rather than rely on compose ordering, which can't
 * express "GoTrue has finished its own migrations".
 */
async function selfHostBootstrapIfFresh(databaseUrl: string): Promise<void> {
  await withClient(databaseUrl, async (client) => {
    // No-auth fork: provision the stub instead of waiting for GoTrue (see
    // ensureNoAuthStub). The trigger below installs on the stub table; it
    // never fires because nothing writes to auth.users in this fork.
    await ensureNoAuthStub(client);

    const { rows: [present] } = await client.query<{ basejump: boolean; managed: boolean }>(
      "select to_regclass('basejump.account_user') is not null as basejump, to_regclass('kortix.accounts') is not null as managed",
    );
    if (present?.basejump || present?.managed) {
      console.log('[migrate] prerequisites already present (basejump stub or managed schema) — skipping bootstrap.');
      return;
    }

    if (!existsSync(BOOTSTRAP_SQL)) {
      throw new Error(`bootstrap SQL missing at ${BOOTSTRAP_SQL} (is packages/db/drizzle bundled in the image?)`);
    }
    console.log('[migrate] fresh database — installing non-kortix prerequisites (credit RPCs + welcome webhook + storage buckets)…');
    const text = readFileSync(BOOTSTRAP_SQL, 'utf-8');
    let applied = 0;
    let skippedStorage = 0;
    let skippedExtensions = 0;
    // drizzle separates statements with this sentinel; we can't split on ';'
    // because function bodies contain semicolons. Run every statement on the
    // SAME session so the leading `SET check_function_bodies = false` persists.
    for (const chunk of text.split('--> statement-breakpoint')) {
      const stmt = chunk.trim();
      if (!stmt) continue;
      const code = stmt.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').trim();
      if (!code) continue; // comment-only chunk
      try {
        await client.query(stmt);
        applied++;
      } catch (err) {
        // The bundled bootstrap also seeds Supabase Storage buckets. A self-host
        // stack runs no Storage service, so the base image's `storage.buckets`
        // lacks the columns these INSERTs use. Those failures are expected and
        // harmless — skip storage-only statements, surface everything else.
        const msg = (err as Error)?.message ?? '';
        if (/\bstorage\./i.test(stmt) || /"buckets"/i.test(msg)) {
          skippedStorage++;
          continue;
        }
        // No-auth fork: Supabase-only extensions (pg_net, pg_cron) do not
        // exist in a stock Postgres build. Skip their CREATE EXTENSION
        // statements; the welcome webhook they power has no GoTrue trigger
        // source here anyway (see ensureNoAuthStub).
        if (/extension .* is not available/i.test(msg)) {
          skippedExtensions++;
          continue;
        }
        console.error(`[migrate] bootstrap statement failed:\n${stmt.slice(0, 300)}`);
        throw err;
      }
    }
    console.log(`[migrate] bootstrap complete (${applied} statements applied, ${skippedStorage} storage statements skipped, ${skippedExtensions} unavailable-extension statements skipped).`);
  });
}

/** The pinned Supabase roots as a PEM file, because pg reads `sslrootcert` from disk. */
function writeSupabaseCaFile(): string {
  const file = join(mkdtempSync(join(tmpdir(), 'kortix-supabase-ca-')), 'root.pem');
  writeFileSync(file, SUPABASE_ROOT_CAS.join(''));
  return file;
}

async function main() {
  const [cmd = 'up', ...rest] = process.argv.slice(2);
  // pg connects in plaintext unless the URL asks for TLS. Supabase certificates
  // chain to Supabase's own root CAs, which Node does not trust: pin them, so
  // the runner checks the server it writes the schema to (CASA 4.1.2).
  const resolvedUrl = resolveUrl(rest);
  const databaseUrl = requiresTls(resolvedUrl) ? verifiedSupabaseUrl(resolvedUrl, writeSupabaseCaFile()) : resolvedUrl;
  const checkOrder = migrationCheckOrder(cmd, databaseUrl, process.env.KORTIX_PREVIEW_MIGRATION);
  const countArg = rest.find((a) => a.startsWith('--count='))?.slice('--count='.length);
  const runtimeMigrations = materializeMigrationRuntimeDirectory(MIGRATIONS_DIR);

  const base = {
    databaseUrl,
    dir: runtimeMigrations.path,
    migrationsTable: 'pgmigrations',
    migrationsSchema: 'kortix_migrations',
    createMigrationsSchema: true,
    checkOrder,
    ...RUNNER_TRANSACTION_MODE,
    verbose: false,
    logger: console,
  } as const;

  console.log(`node-pg-migrate ${cmd}  DB: ${fmtUrl(databaseUrl)}`);
  for (const override of runtimeMigrations.appliedOverrides) {
    console.warn(`[migrate] checksum-guarded runtime override: ${override}`);
  }

  const repairAppliedMigrationRenames = async () => {
    const repaired = await repairMigrationLedger({
      databaseUrl,
      migrationsDir: runtimeMigrations.path,
      applyConnectorMigration: async () => {
        await runner({
          ...base,
          direction: 'up',
          count: 1,
          checkOrder: false,
          file: migrationLedgerRepairConnectorName,
        });
      },
    });
    if (repaired) {
      console.log('[migrate] reconciled renamed migration records.');
    }
  };

  const releaseEarlyAppliedMigrations = async () => {
    const released = await repairEarlyAppliedMigrations(databaseUrl, runtimeMigrations.path);
    for (const name of released) {
      console.warn(`[migrate] released early-applied ${name}; it re-runs after its predecessors.`);
    }
  };

  const applyPendingMigrations = () => withMigrationRetry(
    () => runner({ ...base, direction: 'up', count: Number.POSITIVE_INFINITY }),
    {
      onRetry: (attempt) => {
        console.warn(`[migrate] PostgreSQL deadlock rolled back the transaction; retrying pending migrations (${attempt}/2).`);
      },
      onLockRetry: (attempt) => {
        console.warn(`[migrate] another migration holds the advisory lock; retrying pending migrations (${attempt}/12).`);
      },
    },
  );

  try {
    if (migrationBootstrapsPrerequisites(cmd)) {
      await selfHostBootstrapIfFresh(databaseUrl);
    }
    switch (cmd) {
      case 'up':
        await autoBaselineIfNeeded(base, databaseUrl);
        await repairAppliedMigrationRenames();
        await releaseEarlyAppliedMigrations();
        await applyPendingMigrations();
        return;
      case 'local-up': {
        await autoBaselineIfNeeded(base, databaseUrl);
        if (await repairLocalAuditV2Ledger(databaseUrl, MIGRATIONS_DIR)) {
          console.warn('[migrate] recorded the complete untracked local audit-v2 schema.');
        }
        const invalidIndexes = await dropLocalInvalidIndexes(databaseUrl);
        if (invalidIndexes.length > 0) {
          console.warn(
            `[migrate] dropped invalid local indexes for migration retry: ${invalidIndexes.join(', ')}.`,
          );
        }
        await repairAppliedMigrationRenames();
        await releaseEarlyAppliedMigrations();
        await applyPendingMigrations();
        return;
      }
      case 'preview-up':
      case 'bootstrap':
        // Fresh-DB convenience for self-host: prereqs → then `up`.
        await autoBaselineIfNeeded(base, databaseUrl);
        await repairAppliedMigrationRenames();
        await releaseEarlyAppliedMigrations();
        await applyPendingMigrations();
        return;
      case 'fake':
        await runner({ ...base, direction: 'up', count: Number.POSITIVE_INFINITY, fake: true });
        return;
      case 'down':
        await runner({
          ...base,
          direction: 'down',
          count: countArg ? Number.parseInt(countArg, 10) : 1,
        });
        return;
      case 'status': {
        // Never node-pg-migrate's runner here: its `dryRun` still calls each
        // pending migration's up(), and statements up() runs through
        // pgm.db.query() commit. See migration-status.ts.
        const { pending } = await readMigrationStatus({
          databaseUrl,
          migrationsDir: runtimeMigrations.path,
          checkOrder,
        });
        if (pending.length === 0) console.log('Up to date — no pending migrations.');
        else {
          console.log(`${pending.length} pending migration(s):`);
          for (const name of pending) console.log(`  pending  ${name}`);
        }
        if (pending.length > 0) process.exitCode = 1;
        return;
      }
      default:
        console.error(`Unknown command: ${cmd}. Use: up | local-up | status | down | fake | bootstrap`);
        process.exit(1);
    }
  } finally {
    runtimeMigrations.cleanup();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
