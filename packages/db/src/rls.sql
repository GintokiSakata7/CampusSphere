-- CampusBridge PostgreSQL Row-Level Security (RLS) & Audit Immutability Script
-- Apply after Drizzle migrations using an administrative/migration role.

DO $$
DECLARE
  tbl TEXT;
  tenant_tables TEXT[] := ARRAY[
    'tenant_settings',
    'tenant_memberships',
    'invitations',
    'academic_years',
    'departments',
    'branches',
    'batches',
    'coordinator_scopes',
    'student_profiles',
    'student_academic_records',
    'semester_records',
    'student_custom_field_definitions',
    'companies',
    'recruiters',
    'drives',
    'recruiter_drive_assignments',
    'drive_eligibility_rules',
    'eligibility_overrides',
    'drive_student_eligibility',
    'drive_stages',
    'applications',
    'application_stage_history',
    'offers',
    'offer_status_history',
    'drive_schedules',
    'announcements',
    'announcement_receipts',
    'drive_nudges',
    'mock_tests',
    'mock_test_attempts',
    'file_metadata',
    'file_access_logs',
    'audit_logs',
    'google_oauth_connections',
    'drive_google_form_links',
    'google_sync_logs',
    'google_workspace_workbooks',
    'drive_google_sheet_destinations',
    'google_form_response_receipts'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%I ON %I;', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_%I ON %I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid);',
      tbl,
      tbl
    );
  END LOOP;
END $$;

-- Enforce append-only immutability for audit & history logs when app role `cb_app` exists
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cb_app') THEN
    REVOKE UPDATE, DELETE ON audit_logs, platform_audit_logs, application_stage_history, offer_status_history FROM cb_app;
  END IF;
END $$;
