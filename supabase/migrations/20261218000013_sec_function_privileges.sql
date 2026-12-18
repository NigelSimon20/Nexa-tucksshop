-- Security: every function in the public schema could be executed by anyone, signed in or not,
-- including the internal helpers (_next_number, _touch, _supplier_payment ...) and the server-only
-- functions (create_shop, backfill_shop, the login lockout). They are security definer, so a
-- visitor with the public anon key could, for example, use up another shop's receipt numbers.
--
-- Cause: PostgreSQL grants EXECUTE on new functions to PUBLIC. Migration 2 revoked it with
-- "alter default privileges in schema public", but a per-schema default can only add to the
-- built-in grant, never remove it. Removing it needs the role-wide form used here.
--
-- After this, a function is callable from the app only if a migration grants it to authenticated.
-- The service role (server routes and scripts) keeps its explicit grant.

alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres grant execute on functions to service_role;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to service_role;
