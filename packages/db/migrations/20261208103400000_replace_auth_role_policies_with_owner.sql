-- Migration: replace_auth_role_policies_with_owner
--
-- Single-user fork: replace every role-check-based RLS policy with an
-- owner-only policy keyed on the one fixed owner principal
-- (apps/api/src/shared/owner.ts OWNER_USER_ID,
-- '00000000-0000-0000-0000-000000000001').
--
-- Inventory (counted 2026-12-08): 58 policy definitions in
-- packages/db/migrations/ (supabase/ has none) cover 19 tables. Every policy
-- name ever created on those 19 tables is dropped below with IF EXISTS,
-- including names that only appear in later DROP/ALTER statements and were
-- never CREATE'd in a repo migration (hosted-baseline names):
--   public.credit_accounts "Users can view own credit account",
--   public.referrals "Users can view own referrals as referred" and
--     "Users can view own referrals as referrer".
-- One new policy per table (19 total): 17 FOR ALL, plus basejump.accounts
-- FOR SELECT and public.contact_forms FOR INSERT (see scope notes).
--
-- Predicate design: the old role check (role equals service_role) becomes
-- an identity check `(select auth.uid()) = '<owner>'`. The role-check
-- function appears zero times in this file; `auth.uid()` is
-- kept only as the owner-identity test, in the uncorrelated-subquery
-- (InitPlan) form the repo's own rls_initplan migrations use.
--
-- Runtime effect: the API connects as the `postgres` superuser
-- (postgresql://postgres:...@supabase-db:5432/postgres), which bypasses RLS,
-- so app behaviour is unchanged. These policies gate only non-superuser
-- paths (PostgREST / direct roles). A session without a JWT gets
-- auth.uid() = NULL and is denied by design: in this fork the only
-- legitimate non-superuser actor is the owner presenting the owner JWT.
--
-- Command-scope notes (owner keeps the existing effect, nothing wider):
--   basejump.accounts: SELECT only. No service-role write policy ever
--     existed on this table, so owner FOR ALL would have invented write
--     access; owner SELECT preserves exactly what the owner had.
--   public.contact_forms: INSERT only. The original policy was PUBLIC
--     write (anon + authenticated WITH CHECK (true)) -- the one policy in
--     the set whose meaning was public, not owner. It is narrowed to the
--     owner here per the fork's owner-only rule; the web form is unaffected
--     because submissions go through the API
--     (apps/api/src/platform/services/contact-forms.ts) as the superuser.
--
-- Ambiguous policies (owner keeps the existing effect; see above):
--   public.credit_usage "Users can view their own credit usage" compared
--     `(select auth.uid()) = account_id` -- a user id against an account id,
--     true only if the two ids ever coincided. In practice the owner's
--     access came from the service-role policy; owner FOR ALL preserves it.
--   kortix.credit_* user/member policies referenced three different
--     membership models across eras (basejump.account_user, then
--     kortix.account_members, then kortix.role_assignments). The union of
--     what the owner could do was full access via the service-role policy
--     in every era, so owner FOR ALL preserves it; no membership table is
--     consulted any more.
--   public.daily_refresh_tracking "Service role only access" used
--     USING (true) for service_role. Owner-only is strictly narrower for
--     non-owner service-role sessions, which no longer exist in this fork.
--
-- Out of scope (left for a follow-up; NOT covered by the 58):
--   public.webhook_events, public.user_roles, public.threads,
--   public.projects, public.credit_ledger, public.credit_purchases,
--   storage.objects, public.agents,
--   basejump.account_user -- legacy hosted-baseline policies, some still
--   role-check-based (see the *_rls_initplan migrations). They are not
--   touched here because the 58 policy definitions never cover them.
--
-- No data changes anywhere in this file. Forward-only. Each table section
-- is guarded by to_regclass so fresh baselines lacking a legacy table are
-- a no-op for that table.
--
-- mixed-version-safe: dropping/replacing RLS policies cannot 500 an old
-- app version -- the running API connects as the postgres superuser and
-- bypasses RLS entirely, and the new policies authorize the same owner
-- rows the old ones did.
--
-- SAFETY HEADER (house rules -- see packages/db/MIGRATIONS.md#zero-downtime-rules).
set lock_timeout = '2s';
set statement_timeout = '30s';

DO $$
DECLARE
  owner_id text := '00000000-0000-0000-0000-000000000001';
BEGIN
  -- 1. basejump.accounts: SELECT only (see header).
  IF to_regclass('basejump.accounts') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Accounts are viewable by primary owner" ON basejump.accounts;
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR SELECT USING ((select auth.uid()) = %L)',
      'owner_select', 'basejump', 'accounts', owner_id);
  END IF;

  -- 2. kortix.account_deletion_requests
  IF to_regclass('kortix.account_deletion_requests') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Service role can manage deletion requests" ON kortix.account_deletion_requests;
    DROP POLICY IF EXISTS "Users can view their own deletion requests" ON kortix.account_deletion_requests;
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR ALL USING ((select auth.uid()) = %L) WITH CHECK ((select auth.uid()) = %L)',
      'owner_full_access', 'kortix', 'account_deletion_requests', owner_id, owner_id);
  END IF;

  -- 3. kortix.credit_accounts
  IF to_regclass('kortix.credit_accounts') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Service role manages credit accounts" ON kortix.credit_accounts;
    DROP POLICY IF EXISTS "Users can view own credit account" ON kortix.credit_accounts;
    DROP POLICY IF EXISTS "users can view credit accounts" ON kortix.credit_accounts;
    DROP POLICY IF EXISTS team_members_can_view_credit_account ON kortix.credit_accounts;
    DROP POLICY IF EXISTS team_owners_can_manage_credits ON kortix.credit_accounts;
    DROP POLICY IF EXISTS credit_accounts_member_select ON kortix.credit_accounts;
    DROP POLICY IF EXISTS credit_accounts_owner_manage ON kortix.credit_accounts;
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR ALL USING ((select auth.uid()) = %L) WITH CHECK ((select auth.uid()) = %L)',
      'owner_full_access', 'kortix', 'credit_accounts', owner_id, owner_id);
  END IF;

  -- 4. kortix.credit_balance
  IF to_regclass('kortix.credit_balance') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Service role can manage all credit balances" ON kortix.credit_balance;
    DROP POLICY IF EXISTS "Users can view their own credit balance" ON kortix.credit_balance;
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR ALL USING ((select auth.uid()) = %L) WITH CHECK ((select auth.uid()) = %L)',
      'owner_full_access', 'kortix', 'credit_balance', owner_id, owner_id);
  END IF;

  -- 5. kortix.credit_ledger
  IF to_regclass('kortix.credit_ledger') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Service role manages ledger" ON kortix.credit_ledger;
    DROP POLICY IF EXISTS "Users can view own ledger" ON kortix.credit_ledger;
    DROP POLICY IF EXISTS "users can view credit ledger" ON kortix.credit_ledger;
    DROP POLICY IF EXISTS team_members_can_view_ledger ON kortix.credit_ledger;
    DROP POLICY IF EXISTS credit_ledger_member_select ON kortix.credit_ledger;
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR ALL USING ((select auth.uid()) = %L) WITH CHECK ((select auth.uid()) = %L)',
      'owner_full_access', 'kortix', 'credit_ledger', owner_id, owner_id);
  END IF;

  -- 6. kortix.credit_purchases
  IF to_regclass('kortix.credit_purchases') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Service role can manage all credit purchases" ON kortix.credit_purchases;
    DROP POLICY IF EXISTS "users can view credit purchases" ON kortix.credit_purchases;
    DROP POLICY IF EXISTS credit_purchases_member_select ON kortix.credit_purchases;
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR ALL USING ((select auth.uid()) = %L) WITH CHECK ((select auth.uid()) = %L)',
      'owner_full_access', 'kortix', 'credit_purchases', owner_id, owner_id);
  END IF;

  -- 7. kortix.credit_usage
  IF to_regclass('kortix.credit_usage') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Service role can manage all credit usage" ON kortix.credit_usage;
    DROP POLICY IF EXISTS "Users can view their own credit usage" ON kortix.credit_usage;
    DROP POLICY IF EXISTS credit_usage_member_select ON kortix.credit_usage;
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR ALL USING ((select auth.uid()) = %L) WITH CHECK ((select auth.uid()) = %L)',
      'owner_full_access', 'kortix', 'credit_usage', owner_id, owner_id);
  END IF;

  -- 8. public.account_deletion_requests
  IF to_regclass('public.account_deletion_requests') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Service role can manage deletion requests" ON public.account_deletion_requests;
    DROP POLICY IF EXISTS "Users can view their own deletion requests" ON public.account_deletion_requests;
    DROP POLICY IF EXISTS "Service role can insert deletion requests" ON public.account_deletion_requests;
    DROP POLICY IF EXISTS "Service role can update deletion requests" ON public.account_deletion_requests;
    DROP POLICY IF EXISTS "Service role can delete deletion requests" ON public.account_deletion_requests;
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR ALL USING ((select auth.uid()) = %L) WITH CHECK ((select auth.uid()) = %L)',
      'owner_full_access', 'public', 'account_deletion_requests', owner_id, owner_id);
  END IF;

  -- 9. public.api_keys
  IF to_regclass('public.api_keys') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users can manage their own API keys" ON public.api_keys;
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR ALL USING ((select auth.uid()) = %L) WITH CHECK ((select auth.uid()) = %L)',
      'owner_full_access', 'public', 'api_keys', owner_id, owner_id);
  END IF;

  -- 10. public.audit_log
  IF to_regclass('public.audit_log') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Service role manages audit log" ON public.audit_log;
    DROP POLICY IF EXISTS "Users can view own audit log" ON public.audit_log;
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR ALL USING ((select auth.uid()) = %L) WITH CHECK ((select auth.uid()) = %L)',
      'owner_full_access', 'public', 'audit_log', owner_id, owner_id);
  END IF;

  -- 11. public.checkout_clicks
  IF to_regclass('public.checkout_clicks') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users can track their own checkout clicks" ON public.checkout_clicks;
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR ALL USING ((select auth.uid()) = %L) WITH CHECK ((select auth.uid()) = %L)',
      'owner_full_access', 'public', 'checkout_clicks', owner_id, owner_id);
  END IF;

  -- 12. public.contact_forms: INSERT only; was public write (see header).
  IF to_regclass('public.contact_forms') IS NOT NULL THEN
    DROP POLICY IF EXISTS contact_forms_insert ON public.contact_forms;
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR INSERT WITH CHECK ((select auth.uid()) = %L)',
      'owner_insert', 'public', 'contact_forms', owner_id);
  END IF;

  -- 13. public.credit_accounts
  IF to_regclass('public.credit_accounts') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Service role manages credit accounts" ON public.credit_accounts;
    DROP POLICY IF EXISTS "Users can view own credit account" ON public.credit_accounts;
    DROP POLICY IF EXISTS credit_accounts_service_insert ON public.credit_accounts;
    DROP POLICY IF EXISTS credit_accounts_service_update ON public.credit_accounts;
    DROP POLICY IF EXISTS credit_accounts_service_delete ON public.credit_accounts;
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR ALL USING ((select auth.uid()) = %L) WITH CHECK ((select auth.uid()) = %L)',
      'owner_full_access', 'public', 'credit_accounts', owner_id, owner_id);
  END IF;

  -- 14. public.credit_usage
  IF to_regclass('public.credit_usage') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Service role can manage all credit usage" ON public.credit_usage;
    DROP POLICY IF EXISTS "Users can view their own credit usage" ON public.credit_usage;
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR ALL USING ((select auth.uid()) = %L) WITH CHECK ((select auth.uid()) = %L)',
      'owner_full_access', 'public', 'credit_usage', owner_id, owner_id);
  END IF;

  -- 15. public.daily_refresh_tracking
  IF to_regclass('public.daily_refresh_tracking') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Service role only access" ON public.daily_refresh_tracking;
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR ALL USING ((select auth.uid()) = %L) WITH CHECK ((select auth.uid()) = %L)',
      'owner_full_access', 'public', 'daily_refresh_tracking', owner_id, owner_id);
  END IF;

  -- 16. public.referrals (includes hosted-baseline names, see header)
  IF to_regclass('public.referrals') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Service role manages referrals" ON public.referrals;
    DROP POLICY IF EXISTS "Users can view own referrals as referred" ON public.referrals;
    DROP POLICY IF EXISTS "Users can view own referrals as referrer" ON public.referrals;
    DROP POLICY IF EXISTS referrals_service_insert ON public.referrals;
    DROP POLICY IF EXISTS referrals_service_update ON public.referrals;
    DROP POLICY IF EXISTS referrals_service_delete ON public.referrals;
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR ALL USING ((select auth.uid()) = %L) WITH CHECK ((select auth.uid()) = %L)',
      'owner_full_access', 'public', 'referrals', owner_id, owner_id);
  END IF;

  -- 17. public.renewal_processing
  IF to_regclass('public.renewal_processing') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Service role full access on renewal_processing" ON public.renewal_processing;
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR ALL USING ((select auth.uid()) = %L) WITH CHECK ((select auth.uid()) = %L)',
      'owner_full_access', 'public', 'renewal_processing', owner_id, owner_id);
  END IF;

  -- 18. public.resources
  IF to_regclass('public.resources') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Account members can view resources for their accounts" ON public.resources;
    DROP POLICY IF EXISTS "Account members can update resources for their accounts" ON public.resources;
    DROP POLICY IF EXISTS "Account members can insert resources for their accounts" ON public.resources;
    DROP POLICY IF EXISTS "Account members can delete resources for their accounts" ON public.resources;
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR ALL USING ((select auth.uid()) = %L) WITH CHECK ((select auth.uid()) = %L)',
      'owner_full_access', 'public', 'resources', owner_id, owner_id);
  END IF;

  -- 19. public.user_memories
  IF to_regclass('public.user_memories') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users can view their own memories" ON public.user_memories;
    DROP POLICY IF EXISTS "Users can insert their own memories" ON public.user_memories;
    DROP POLICY IF EXISTS "Users can update their own memories" ON public.user_memories;
    DROP POLICY IF EXISTS "Users can delete their own memories" ON public.user_memories;
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR ALL USING ((select auth.uid()) = %L) WITH CHECK ((select auth.uid()) = %L)',
      'owner_full_access', 'public', 'user_memories', owner_id, owner_id);
  END IF;
END
$$;

-- Self-check (notice only, never fails the migration): any policy left on
-- the 19 tables above that still mentions the role-check function is
-- reported here.
DO $$
DECLARE
  leftover int;
  total int;
BEGIN
  SELECT count(*) INTO total FROM pg_policies
    WHERE (schemaname, tablename) IN (
      ('basejump','accounts'),
      ('kortix','account_deletion_requests'), ('kortix','credit_accounts'),
      ('kortix','credit_balance'), ('kortix','credit_ledger'),
      ('kortix','credit_purchases'), ('kortix','credit_usage'),
      ('public','account_deletion_requests'), ('public','api_keys'),
      ('public','audit_log'), ('public','checkout_clicks'),
      ('public','contact_forms'), ('public','credit_accounts'),
      ('public','credit_usage'),
      ('public','daily_refresh_tracking'), ('public','referrals'),
      ('public','renewal_processing'), ('public','resources'),
      ('public','user_memories'));
  SELECT count(*) INTO leftover FROM pg_policies
    WHERE (schemaname, tablename) IN (
      ('basejump','accounts'),
      ('kortix','account_deletion_requests'), ('kortix','credit_accounts'),
      ('kortix','credit_balance'), ('kortix','credit_ledger'),
      ('kortix','credit_purchases'), ('kortix','credit_usage'),
      ('public','account_deletion_requests'), ('public','api_keys'),
      ('public','audit_log'), ('public','checkout_clicks'),
      ('public','contact_forms'), ('public','credit_accounts'),
      ('public','credit_usage'),
      ('public','daily_refresh_tracking'), ('public','referrals'),
      ('public','renewal_processing'), ('public','resources'),
      ('public','user_memories'))
      AND (coalesce(qual, '') ILIKE '%auth.role%'
        OR coalesce(with_check, '') ILIKE '%auth.role%');
  RAISE NOTICE 'replace_auth_role_policies_with_owner: % policies on the 19 owner tables, % still mention the role check (expected 0)',
    total, leftover;
END
$$;
