-- One-time owner setup for a NEW isolated E2E project only. Never run in CI or migrations.
-- Replace both __E2E_BRANCH_ID__ markers with the independently verified Neon branch ID.
-- Existing role or schema? Stop and audit it instead of reusing its permissions.
BEGIN;
DO $guard$
BEGIN
  IF current_database() <> 'neondb' OR current_user <> 'neondb_owner'
     OR current_setting('neon.branch_id', true) IS DISTINCT FROM '__E2E_BRANCH_ID__' THEN
    RAISE EXCEPTION 'Expected the approved isolated E2E branch and database owner';
  END IF;
END;
$guard$;

CREATE ROLE bizfolio_e2e_verifier LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE SCHEMA ibf_e2e AUTHORIZATION neondb_owner;
REVOKE ALL ON SCHEMA ibf_e2e FROM PUBLIC;

CREATE FUNCTION ibf_e2e.confirm_signup(target_email text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $function$
DECLARE
  affected integer;
BEGIN
  IF current_setting('neon.branch_id', true) IS DISTINCT FROM '__E2E_BRANCH_ID__'
     OR session_user <> 'bizfolio_e2e_verifier'
     OR target_email IS NULL
     OR (target_email <> 'e2e-admin@example.test' AND
         target_email COLLATE "C" !~ '^e2e[+](local|[0-9]+)-[a-z0-9]+-[0-9a-f]{6}(-staff|-ca)?@example[.]test$') THEN
    RAISE EXCEPTION 'Only isolated E2E test identities allowed';
  END IF;
  UPDATE neon_auth."user" SET "emailVerified" = true WHERE email = target_email;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one synthetic signup';
  END IF;
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION ibf_e2e.confirm_signup(text) FROM PUBLIC;
GRANT USAGE ON SCHEMA ibf_e2e TO bizfolio_e2e_verifier;
GRANT EXECUTE ON FUNCTION ibf_e2e.confirm_signup(text) TO bizfolio_e2e_verifier;
COMMIT;
