-- Migration: seed_owner_workspace
--
-- backfill-safe: kortix.accounts / kortix.account_memberships /
-- kortix.role_assignments / kortix.projects — at most ONE row per table (every
-- insert is `where not exists` on the same fixed owner id), so no writer queues
-- behind it for any measurable time; and on a deployment that already seeded
-- (the only real one), every statement is a no-op index probe.
--
-- Single-user fork: seed the fixed owner account and a default workspace.
--
-- Why this exists: 20261208095921000_consolidate_users_to_owner.sql was
-- supposed to create this anchor (synthetic owner account
-- '00000000-0000-0000-0000-000000000001' when accounts is empty), but on a
-- fresh local database it never landed: it uses
-- `create temp table _owner_anchor ... on commit drop`, and the migration
-- runner executes .sql files statement-by-statement in autocommit, so the
-- temp table is dropped the moment CREATE commits and the later inserts
-- reference a table that no longer exists (reproduced with psql:
-- `relation "_owner_anchor" does not exist`; accounts stayed empty after a
-- MIGRATE_EXIT:0 bootstrap). This migration does the same anchoring with no
-- temp table at all, so it works under either execution mode.
--
-- Rows created (idempotent — every insert is guarded by NOT EXISTS):
--   accounts            '00000000-0000-0000-0000-000000000001' / 'Owner'
--   account_memberships owner, is_super_admin = true
--   role_assignments    owner account role (system 'owner')
--   projects            'My Workspace', repo_url '' (no repository)
-- The project cannot be created through the API here: POST
-- /v1/projects/provision answers 503 "Managed git provider \"github\" is not
-- configured on this server" (no managed git, and the config-volume fallback
-- needs PLATINUM_API_KEY). A repo-less project (repo_url '') is the same
-- shape the config-volume path would store.
-- No row is deleted anywhere in this file.
--
-- SAFETY HEADER (house rules -- see packages/db/MIGRATIONS.md#zero-downtime-rules).
set lock_timeout = '2s';
set statement_timeout = '30s';

-- 1. Owner account anchor.
insert into kortix.accounts (account_id, name)
select '00000000-0000-0000-0000-000000000001'::uuid, 'Owner'
where not exists (
  select 1 from kortix.accounts
  where account_id = '00000000-0000-0000-0000-000000000001'::uuid
);

-- 2. Owner membership anchor: super-admin member of the owner account.
insert into kortix.account_memberships (user_id, account_id, is_super_admin)
select '00000000-0000-0000-0000-000000000001'::uuid,
  '00000000-0000-0000-0000-000000000001'::uuid, true
where not exists (
  select 1 from kortix.account_memberships
  where user_id = '00000000-0000-0000-0000-000000000001'::uuid
    and account_id = '00000000-0000-0000-0000-000000000001'::uuid
);

-- 3. Owner role anchor: the system 'owner' account role, so the
-- account_members view shows the owner as owner (without this,
-- GET /v1/projects answers 403 "You do not have access to this workspace").
insert into kortix.role_assignments
  (account_id, principal_type, principal_id, role_id, scope_type, source)
select '00000000-0000-0000-0000-000000000001'::uuid, 'user',
  '00000000-0000-0000-0000-000000000001'::uuid,
  r.role_id, 'account', 'system'
from kortix.roles r
where r.account_id is null and r.key = 'owner' and r.scope_type = 'account'
  and not exists (
    select 1 from kortix.role_assignments ra
    where ra.account_id = '00000000-0000-0000-0000-000000000001'::uuid
      and ra.principal_type = 'user'
      and ra.principal_id = '00000000-0000-0000-0000-000000000001'::uuid
      and ra.role_id = r.role_id
      and ra.scope_type = 'account'
  );

-- 4. Default workspace: one active project per account
-- (uq_projects_workspace_account). Seeded only when the account has no
-- active project yet, so a later provisioned project is never clobbered.
insert into kortix.projects (account_id, name, repo_url)
select '00000000-0000-0000-0000-000000000001'::uuid, 'My Workspace', ''
where not exists (
  select 1 from kortix.projects
  where account_id = '00000000-0000-0000-0000-000000000001'::uuid
    and status = 'active'
    and not split_pending
);
