-- Migration: consolidate_users_to_owner
--
-- Single-user fork: consolidate every user identity reference onto the one
-- fixed owner principal (apps/api/src/shared/owner.ts OWNER_USER_ID,
-- '00000000-0000-0000-0000-000000000001'). No row is deleted anywhere in this
-- file. Rows that cannot be remapped without violating a unique constraint
-- (or deleting a loser row) are left pointing at their old user id and
-- counted in the NOTICE block at the end.
--
-- Owner account anchor: there is no fixed owner account id in the codebase
-- (the owner contract is a user id only). The canonical owner account is the
-- OLDEST existing accounts row (same "oldest first" order as
-- apps/api/src/accounts/core/account-order.ts). Only when accounts is empty
-- is a synthetic owner account row created, with the fixed id
-- '00000000-0000-0000-0000-000000000002' in the same reserved range as the
-- owner user id. Other accounts are NOT merged or deleted: merging them
-- would need balance arithmetic plus deleting the loser row (credit_accounts
-- is keyed by account_id), which the no-deletion rule forbids.
--
-- Table decisions (schema source: packages/db/src/schema/kortix.ts):
--   accounts               anchor only (see above); existing rows untouched.
--   account_memberships    user_id -> owner (keeper per account_id). NOTE:
--                          account_members is a VIEW over this table plus
--                          role_assignments, so it is consolidated through
--                          these two physical tables, never written directly.
--   account_invitations    invited_by, accepted_by_user_id -> owner.
--                          No unique constraint on either column.
--   role_assignments       principal_id -> owner where principal_type =
--                          'user' (keeper per assignment identity). This is
--                          the physical backing of the project_members VIEW.
--   project_access_requests requester_user_id -> owner (keeper per project
--                          for pending rows: partial unique index on
--                          project_id + requester_user_id); reviewed_by ->
--                          owner (no unique constraint).
--   account_scim_users     user_id -> owner (no unique constraint on it).
--   sandbox_members        user_id -> owner (keeper per sandbox_id: unique
--                          index on sandbox_id + user_id).
--   billing_customers, credit_accounts, credit_ledger, credit_usage:
--                          UNTOUCHED. Money data stays exactly as it is;
--                          account_id is not remapped here.
--   credit_balance: NO SUCH TABLE in kortix.ts; the balance lives in
--                          credit_accounts.balance_precise.
--   projects, project_sessions and every other account_id FK table:
--                          account_id NOT remapped in this migration (dozens
--                          of tables, unique-constraint collisions, needs a
--                          separate merge decision, not a silent remap).
--   created_by / updated_by / granted_by / added_by columns: audit trail,
--                          kept as written.
--   person_deletion_requests: EXCLUDED. user_id is its primary key and the
--                          row is a deletion receipt that outlives the login
--                          by design; folding several persons' receipts into
--                          one owner row would destroy them.
--
-- SAFETY HEADER (house rules -- see packages/db/MIGRATIONS.md#zero-downtime-rules).
-- Tune these down further for large/hot tables; raise statement_timeout only
-- for an operation you've deliberately reasoned about (e.g. a NOT VALID
-- constraint's later VALIDATE, or a batched backfill with its own paging).
set lock_timeout = '2s';
set statement_timeout = '30s';

-- backfill-safe: identity/membership tables only (small row counts, no
-- prod-scale backfill); single-transaction DML, no DDL, no index builds.
-- Mixed-version-safe: no DDL at all, so no old-code window to consider.
-- No data is deleted; the keeper pattern below leaves unmappable rows in
-- place instead of removing them.

-- 1. Canonical owner account: the oldest accounts row, or a synthetic owner
--    account row when accounts is empty.
create temp table _owner_anchor (account_id uuid primary key) on commit drop;

insert into _owner_anchor (account_id)
select account_id
from kortix.accounts
order by created_at asc, account_id asc
limit 1;

insert into kortix.accounts (account_id, name)
select '00000000-0000-0000-0000-000000000002'::uuid, 'Owner'
where not exists (select 1 from _owner_anchor);

insert into _owner_anchor (account_id)
select '00000000-0000-0000-0000-000000000002'::uuid
where not exists (select 1 from _owner_anchor);

-- 2. Owner membership anchor: the owner is a super-admin member of the
--    canonical owner account.
insert into kortix.account_memberships (user_id, account_id, is_super_admin)
select '00000000-0000-0000-0000-000000000001'::uuid, account_id, true
from _owner_anchor
on conflict (user_id, account_id) do update set is_super_admin = true;

-- 3. Owner role anchor: the system 'owner' account role, so the
--    account_members view shows the owner as owner (its account_role comes
--    from role_assignments, not from account_memberships).
insert into kortix.role_assignments
  (account_id, principal_type, principal_id, role_id, scope_type, source)
select a.account_id, 'user',
  '00000000-0000-0000-0000-000000000001'::uuid,
  r.role_id, 'account', 'system'
from _owner_anchor a
join kortix.roles r
  on r.account_id is null and r.key = 'owner' and r.scope_type = 'account'
where not exists (
  select 1 from kortix.role_assignments ra
  where ra.account_id = a.account_id
    and ra.principal_type = 'user'
    and ra.principal_id = '00000000-0000-0000-0000-000000000001'::uuid
    and ra.role_id = r.role_id
    and ra.scope_type = 'account'
);

-- 4. account_memberships: one owner row per account. Keeper per account_id is
--    the super-admin row if one exists, else the earliest join. Accounts that
--    already have an owner row (the canonical owner account, step 2) keep
--    their other members untouched: updating them would violate the
--    (user_id, account_id) primary key, and deleting them is forbidden.
with keepers as (
  select distinct on (account_id) account_id, user_id as keeper_user_id
  from kortix.account_memberships
  where user_id <> '00000000-0000-0000-0000-000000000001'::uuid
  order by account_id, is_super_admin desc, joined_at asc, user_id asc
)
update kortix.account_memberships m
set user_id = '00000000-0000-0000-0000-000000000001'::uuid
from keepers k
where m.account_id = k.account_id
  and m.user_id = k.keeper_user_id
  and not exists (
    select 1 from kortix.account_memberships o
    where o.account_id = m.account_id
      and o.user_id = '00000000-0000-0000-0000-000000000001'::uuid
  );

-- 5. account_invitations: who invited / who accepted. No unique constraint
--    on either column, so a plain remap cannot collide.
update kortix.account_invitations
set invited_by = '00000000-0000-0000-0000-000000000001'::uuid
where invited_by is not null
  and invited_by <> '00000000-0000-0000-0000-000000000001'::uuid;

update kortix.account_invitations
set accepted_by_user_id = '00000000-0000-0000-0000-000000000001'::uuid
where accepted_by_user_id is not null
  and accepted_by_user_id <> '00000000-0000-0000-0000-000000000001'::uuid;

-- 6. role_assignments: user principals become the owner. Keeper per
--    assignment identity (account, role, scope, object) is the earliest
--    grant; identities that already have an owner grant are skipped, because
--    the uq_role_assignments_identity unique index would reject the second
--    owner row for the same identity.
with keepers as (
  select distinct on
    (account_id, role_id, scope_type, scope_id, object_type, object_id)
    assignment_id
  from kortix.role_assignments
  where principal_type = 'user'
    and principal_id <> '00000000-0000-0000-0000-000000000001'::uuid
  order by account_id, role_id, scope_type, scope_id, object_type, object_id,
    created_at asc, assignment_id asc
)
update kortix.role_assignments r
set principal_id = '00000000-0000-0000-0000-000000000001'::uuid
from keepers k
where r.assignment_id = k.assignment_id
  and not exists (
    select 1 from kortix.role_assignments o
    where o.account_id = r.account_id
      and o.principal_type = 'user'
      and o.principal_id = '00000000-0000-0000-0000-000000000001'::uuid
      and o.role_id = r.role_id
      and o.scope_type = r.scope_type
      and o.scope_id is not distinct from r.scope_id
      and o.object_type is not distinct from r.object_type
      and o.object_id is not distinct from r.object_id
  );

-- 7. project_access_requests: the requester becomes the owner. Keeper per
--    project is the earliest request (the pending-only unique index on
--    project_id + requester_user_id forbids two pending owner requests for
--    one project). reviewed_by has no unique constraint.
with keepers as (
  select distinct on (project_id) request_id
  from kortix.project_access_requests
  where requester_user_id <> '00000000-0000-0000-0000-000000000001'::uuid
  order by project_id, created_at asc, request_id asc
)
update kortix.project_access_requests p
set requester_user_id = '00000000-0000-0000-0000-000000000001'::uuid
from keepers k
where p.request_id = k.request_id
  and not exists (
    select 1 from kortix.project_access_requests o
    where o.project_id = p.project_id
      and o.requester_user_id = '00000000-0000-0000-0000-000000000001'::uuid
      and o.status = 'pending'
      and p.status = 'pending'
  );

update kortix.project_access_requests
set reviewed_by = '00000000-0000-0000-0000-000000000001'::uuid
where reviewed_by is not null
  and reviewed_by <> '00000000-0000-0000-0000-000000000001'::uuid;

-- 8. account_scim_users: the linked user becomes the owner. No unique
--    constraint on user_id, so a plain remap cannot collide.
update kortix.account_scim_users
set user_id = '00000000-0000-0000-0000-000000000001'::uuid
where user_id is not null
  and user_id <> '00000000-0000-0000-0000-000000000001'::uuid;

-- 9. sandbox_members: one owner row per sandbox. Keeper per sandbox_id is
--    the earliest added member; sandboxes that already have an owner row
--    keep their other members untouched (unique index on
--    sandbox_id + user_id; deleting the losers is forbidden).
with keepers as (
  select distinct on (sandbox_id) sandbox_id, user_id as keeper_user_id
  from kortix.sandbox_members
  where user_id <> '00000000-0000-0000-0000-000000000001'::uuid
  order by sandbox_id, added_at asc, user_id asc
)
update kortix.sandbox_members s
set user_id = '00000000-0000-0000-0000-000000000001'::uuid
from keepers k
where s.sandbox_id = k.sandbox_id
  and s.user_id = k.keeper_user_id
  and not exists (
    select 1 from kortix.sandbox_members o
    where o.sandbox_id = s.sandbox_id
      and o.user_id = '00000000-0000-0000-0000-000000000001'::uuid
  );

-- 10. Report what could not be consolidated without deleting rows. Non-zero
--     counts here are expected when an account/sandbox/project had several
--     members: the keeper rows above are the owner now, the rest stay
--     addressable by their old user ids until a follow-up decides their fate.
do $$
declare
  v_memberships bigint;
  v_roles bigint;
  v_requests bigint;
  v_sandboxes bigint;
begin
  select count(*) into v_memberships from kortix.account_memberships
    where user_id <> '00000000-0000-0000-0000-000000000001'::uuid;
  select count(*) into v_roles from kortix.role_assignments
    where principal_type = 'user'
      and principal_id <> '00000000-0000-0000-0000-000000000001'::uuid;
  select count(*) into v_requests from kortix.project_access_requests
    where requester_user_id <> '00000000-0000-0000-0000-000000000001'::uuid;
  select count(*) into v_sandboxes from kortix.sandbox_members
    where user_id <> '00000000-0000-0000-0000-000000000001'::uuid;
  raise notice 'consolidate_users_to_owner leftovers: account_memberships=%, role_assignments(user)=%, project_access_requests=%, sandbox_members=%',
    v_memberships, v_roles, v_requests, v_sandboxes;
end $$;

-- Down Migration
-- Forward-only for the user_id remaps: the original user ids are not stored
-- anywhere by this migration, so they cannot be restored. Down removes only
-- the anchor rows this migration can prove it created: the synthetic owner
-- account row ('00000000-0000-0000-0000-000000000002', created only when
-- accounts was empty), its owner membership row, and its owner role
-- assignment. When the canonical owner account pre-existed, down leaves its
-- owner membership and role rows in place.
delete from kortix.role_assignments
where account_id = '00000000-0000-0000-0000-000000000002'::uuid
  and principal_type = 'user'
  and principal_id = '00000000-0000-0000-0000-000000000001'::uuid
  and scope_type = 'account';

delete from kortix.account_memberships
where account_id = '00000000-0000-0000-0000-000000000002'::uuid
  and user_id = '00000000-0000-0000-0000-000000000001'::uuid;

delete from kortix.accounts
where account_id = '00000000-0000-0000-0000-000000000002'::uuid;
