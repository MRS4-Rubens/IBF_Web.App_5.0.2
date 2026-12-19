-- Run as bizfolio_migration after schema migrations on the verified target.
-- Manual only. No role creation, data changes, default grants or Neon Auth access.
BEGIN;
DO $roles$
BEGIN
  IF current_user <> 'bizfolio_migration' THEN
    RAISE EXCEPTION 'Use the migration role on the intended database';
  END IF;
  IF has_schema_privilege('bizfolio_app', 'public', 'CREATE')
     OR has_database_privilege('bizfolio_app', current_database(), 'CREATE') THEN
    RAISE EXCEPTION 'Unexpected application DDL privileges';
  END IF;
END
$roles$;

GRANT SELECT, INSERT, UPDATE ON
  public.businesses, public.users, public.business_invitations,
  public.customers, public.products, public.financial_years,
  public.invoice_number_counters, public.payments,
  public.subscription_requests, public.platform_settings
TO bizfolio_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.invoices, public.invoice_line_items, public.credit_notes,
  public.credit_note_line_items, public.notifications
TO bizfolio_app;

-- Seed tax rates, append audit entries and retain immutable settings history.
GRANT SELECT, INSERT ON public.tax_rates, public.audit_log, public.platform_settings_history
TO bizfolio_app;

-- Only the production project has this role. Never grant broad schema defaults.
DO $backup$
DECLARE ledger_sequence regclass;
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'bizfolio_backup') THEN
    IF has_schema_privilege('bizfolio_backup', 'public', 'CREATE')
       OR has_database_privilege('bizfolio_backup', current_database(), 'CREATE') THEN
      RAISE EXCEPTION 'Unexpected backup DDL privileges';
    END IF;
    GRANT SELECT ON
      public.businesses, public.users, public.business_invitations,
      public.customers, public.products, public.financial_years,
      public.invoice_number_counters, public.payments,
      public.subscription_requests, public.platform_settings,
      public.invoices, public.invoice_line_items, public.credit_notes,
      public.credit_note_line_items, public.notifications,
      public.tax_rates, public.audit_log, public.platform_settings_history
    TO bizfolio_backup;
    GRANT USAGE ON SCHEMA drizzle TO bizfolio_backup;
    GRANT SELECT ON drizzle.__drizzle_migrations TO bizfolio_backup;
    ledger_sequence := pg_get_serial_sequence('drizzle.__drizzle_migrations', 'id')::regclass;
    IF ledger_sequence IS NOT NULL THEN
      EXECUTE format('GRANT SELECT ON SEQUENCE %s TO bizfolio_backup', ledger_sequence);
    END IF;
  END IF;
END
$backup$;
COMMIT;
