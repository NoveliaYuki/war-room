// Package database opens the SQLite database, applies the versioned schema migrations, and restores stored data.
package database

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"

	"war-room/backend/pkg/config"
	"war-room/backend/pkg/models"
)

const schemaSQL = `
CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    company_name TEXT NOT NULL DEFAULT 'Unknown',
    position_title TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('waiting', 'ongoing', 'accepted', 'rejected')),
    salary_type TEXT NOT NULL CHECK (salary_type IN ('limited', 'no_min', 'no_max', 'unknown')),
    salary_min INTEGER NULL,
    salary_max INTEGER NULL,
    salary_currency TEXT NOT NULL DEFAULT 'EUR',
    recruiter_type TEXT NOT NULL DEFAULT 'none' CHECK (recruiter_type IN ('internal', 'external', 'none')),
    recruiter_name TEXT NULL,
    recruiter_agency TEXT NULL,
    recruiter_contact TEXT NULL,
    interviewers_json TEXT NOT NULL DEFAULT '[]',
    job_post_url TEXT NULL,
    avatar_seed TEXT NOT NULL,
    keyword_note TEXT NOT NULL DEFAULT '' CHECK (length(keyword_note) <= 100),
    description TEXT NOT NULL DEFAULT '',
    company_overview TEXT NOT NULL DEFAULT '',
    company_domain TEXT NULL,
    interview_notes TEXT NOT NULL DEFAULT '',
    reasons_to_change TEXT NOT NULL DEFAULT '',
    experience_notes TEXT NOT NULL DEFAULT '',
    expected_salary TEXT NOT NULL DEFAULT '',
    work_arrangement TEXT NOT NULL DEFAULT 'unknown' CHECK (work_arrangement IN ('unknown', 'remote', 'hybrid', 'on_site')),
    is_referral INTEGER NOT NULL DEFAULT 0 CHECK (is_referral IN (0, 1)),
    order_index INTEGER NOT NULL DEFAULT 0,
    status_changed_at INTEGER NOT NULL DEFAULT (unixepoch()),
    application_sent_date TEXT NULL,
    recruiter_first_contact_date TEXT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
    last_activity_at INTEGER NOT NULL DEFAULT (unixepoch()),
    CHECK (salary_min IS NULL OR salary_max IS NULL OR salary_min <= salary_max)
);

CREATE TABLE IF NOT EXISTS stages (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    order_index INTEGER NOT NULL,
    stage_type TEXT NOT NULL CHECK (stage_type IN ('HR', 'Technical', 'Cultural', 'Offer & Decision')),
    custom_title TEXT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'current', 'completed', 'skipped')),
    scheduled_at INTEGER NULL,
    meeting_date TEXT NULL,
    meeting_time TEXT NULL,
    meeting_url TEXT NULL,
    meeting_type TEXT NOT NULL DEFAULT 'video' CHECK (meeting_type IN ('video', 'phone', 'onsite')),
    notes TEXT NOT NULL DEFAULT '',
    recruiter_name TEXT NULL,
    recruiter_type TEXT NOT NULL DEFAULT 'none' CHECK (recruiter_type IN ('internal', 'external', 'none')),
    recruiter_agency TEXT NULL,
    recruiter_contact TEXT NULL,
    interviewers_json TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS stage_questions (
    id TEXT PRIMARY KEY,
    stage_id TEXT NOT NULL REFERENCES stages(id) ON DELETE CASCADE,
    order_index INTEGER NOT NULL,
    question TEXT NOT NULL,
    answer_notes TEXT NOT NULL DEFAULT '',
    is_asked INTEGER NOT NULL DEFAULT 0 CHECK (is_asked IN (0, 1)),
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS attachments (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    stage_id TEXT NULL REFERENCES stages(id) ON DELETE SET NULL,
    original_name TEXT NOT NULL,
    stored_filename TEXT NOT NULL UNIQUE,
    absolute_path TEXT NOT NULL,
    file_size INTEGER NOT NULL CHECK (file_size >= 0),
    mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at INTEGER NOT NULL DEFAULT (unixepoch())
);
`

const schemaIndexesSQL = `
DROP INDEX IF EXISTS idx_stages_job_id;
DROP INDEX IF EXISTS idx_stage_questions_stage_id;
DROP INDEX IF EXISTS idx_attachments_job_id;
DROP INDEX IF EXISTS idx_jobs_status;
DROP INDEX IF EXISTS idx_jobs_order_index;
CREATE TRIGGER IF NOT EXISTS validate_jobs_insert
BEFORE INSERT ON jobs
WHEN (NEW.is_referral NOT IN (0, 1))
  OR (NEW.salary_min IS NOT NULL AND NEW.salary_max IS NOT NULL AND NEW.salary_min > NEW.salary_max)
BEGIN
    SELECT RAISE(ABORT, 'invalid job boolean or salary range');
END;
CREATE TRIGGER IF NOT EXISTS validate_jobs_update
BEFORE UPDATE OF is_referral, salary_min, salary_max ON jobs
WHEN (NEW.is_referral NOT IN (0, 1))
  OR (NEW.salary_min IS NOT NULL AND NEW.salary_max IS NOT NULL AND NEW.salary_min > NEW.salary_max)
BEGIN
    SELECT RAISE(ABORT, 'invalid job boolean or salary range');
END;
CREATE TRIGGER IF NOT EXISTS validate_stages_insert
BEFORE INSERT ON stages
WHEN NEW.recruiter_type NOT IN ('internal', 'external', 'none')
BEGIN
    SELECT RAISE(ABORT, 'invalid stage recruiter type');
END;
CREATE TRIGGER IF NOT EXISTS validate_stages_update
BEFORE UPDATE OF recruiter_type ON stages
WHEN NEW.recruiter_type NOT IN ('internal', 'external', 'none')
BEGIN
    SELECT RAISE(ABORT, 'invalid stage recruiter type');
END;
CREATE TRIGGER IF NOT EXISTS validate_questions_insert
BEFORE INSERT ON stage_questions
WHEN NEW.is_asked NOT IN (0, 1)
BEGIN
    SELECT RAISE(ABORT, 'is_asked must be 0 or 1');
END;
CREATE TRIGGER IF NOT EXISTS validate_questions_update
BEFORE UPDATE OF is_asked ON stage_questions
WHEN NEW.is_asked NOT IN (0, 1)
BEGIN
    SELECT RAISE(ABORT, 'is_asked must be 0 or 1');
END;
CREATE TRIGGER IF NOT EXISTS validate_attachments_insert
BEFORE INSERT ON attachments
WHEN NEW.file_size < 0
BEGIN
    SELECT RAISE(ABORT, 'file_size cannot be negative');
END;
CREATE TRIGGER IF NOT EXISTS validate_attachments_update
BEFORE UPDATE OF file_size ON attachments
WHEN NEW.file_size < 0
BEGIN
    SELECT RAISE(ABORT, 'file_size cannot be negative');
END;
CREATE INDEX IF NOT EXISTS idx_stages_job_order ON stages(job_id, order_index);
CREATE INDEX IF NOT EXISTS idx_stages_job_status_order ON stages(job_id, status, order_index);
CREATE INDEX IF NOT EXISTS idx_stage_questions_stage_order ON stage_questions(stage_id, order_index);
CREATE INDEX IF NOT EXISTS idx_attachments_job_created ON attachments(job_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_status_order ON jobs(status, order_index, updated_at DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_order_updated ON jobs(order_index, updated_at DESC, created_at DESC);
`

// InitDB opens SQLite, applies versioned schema migrations, and restores seed data.
func InitDB(cfg *config.Config) (*sql.DB, error) {
	return initDBWithOpener(cfg, sql.Open)
}

func initDBWithOpener(cfg *config.Config, openDatabase func(string, string) (*sql.DB, error)) (*sql.DB, error) {
	db, err := openDatabase("sqlite", sqliteDataSource(cfg.DBPath))
	if err != nil {
		return nil, fmt.Errorf("failed to open sqlite database: %w", err)
	}
	if err := db.Ping(); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("connect to sqlite database: %w", err)
	}
	if err := configureJournalMode(db); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("configure sqlite journal mode: %w", err)
	}

	if _, err := db.Exec(schemaSQL); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("failed to execute schema: %w", err)
	}
	if err := migrateSchema(db); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("migrate sqlite schema: %w", err)
	}

	restoreFromBackupIfEmpty(db, cfg.BackupPath, cfg.InitialBackupPath, cfg.AttachmentsDir, cfg.CVDir)

	return db, nil
}

func sqliteDataSource(databasePath string) string {
	absolutePath, err := filepath.Abs(databasePath)
	if err == nil {
		databasePath = absolutePath
	}
	location := &url.URL{Scheme: "file", Path: filepath.ToSlash(databasePath)}
	query := url.Values{}
	query.Set("_foreign_keys", "on")
	query.Set("_busy_timeout", "5000")
	query.Set("_synchronous", "NORMAL")
	location.RawQuery = query.Encode()
	return location.String()
}

func configureJournalMode(db *sql.DB) error {
	return configureJournalModeWithSetter(func(mode string) (string, error) {
		var actual string
		var query string
		switch mode {
		case "WAL":
			query = "PRAGMA journal_mode=WAL"
		case "DELETE":
			query = "PRAGMA journal_mode=DELETE"
		default:
			return "", fmt.Errorf("unsupported SQLite journal mode %q", mode)
		}
		err := db.QueryRow(query).Scan(&actual)
		return actual, err
	})
}

func configureJournalModeWithSetter(setJournalMode func(string) (string, error)) error {
	mode, walErr := setJournalMode("WAL")
	if walErr == nil && strings.EqualFold(mode, "wal") {
		return nil
	}

	mode, fallbackErr := setJournalMode("DELETE")
	if fallbackErr != nil {
		return fmt.Errorf("WAL mode failed (%v) and DELETE mode failed: %w", walErr, fallbackErr)
	}
	if !strings.EqualFold(mode, "delete") {
		return fmt.Errorf("SQLite returned unexpected fallback journal mode %q", mode)
	}
	slog.Warn("sqlite WAL mode unavailable; using DELETE journal mode")
	return nil
}

type columnMigration struct {
	table     string
	column    string
	statement string
}

type schemaExecutor interface {
	Exec(query string, args ...any) (sql.Result, error)
	Query(query string, args ...any) (*sql.Rows, error)
}

const latestSchemaVersion = 25

func migrateSchema(db *sql.DB) error {
	var currentVersion int
	if err := db.QueryRow("SELECT COALESCE(MAX(version), 0) FROM schema_migrations").Scan(&currentVersion); err != nil {
		return fmt.Errorf("read current schema version: %w", err)
	}
	if currentVersion > latestSchemaVersion {
		return fmt.Errorf("database schema version %d is newer than supported version %d", currentVersion, latestSchemaVersion)
	}
	for version := currentVersion + 1; version <= latestSchemaVersion; version++ {
		if err := applySchemaMigration(db, version); err != nil {
			return fmt.Errorf("apply schema migration %d: %w", version, err)
		}
	}
	return nil
}

func applySchemaMigration(db *sql.DB, version int) error {
	if version == 9 {
		return applyWaitingStatusMigration(db, version)
	}
	if version == 13 {
		return applyOpenEndedSearchPeriodMigration(db, version)
	}
	if version >= 19 && version <= 21 {
		return applyForeignKeyOffMigration(db, version)
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := runSchemaMigration(tx, version); err != nil {
		return err
	}
	if _, err := tx.Exec("INSERT INTO schema_migrations (version) VALUES (?)", version); err != nil {
		return fmt.Errorf("record migration: %w", err)
	}
	return tx.Commit()
}

func applyOpenEndedSearchPeriodMigration(db *sql.DB, version int) error {
	connection, err := db.Conn(context.Background())
	if err != nil {
		return err
	}
	defer func() { _ = connection.Close() }()
	if _, err := connection.ExecContext(context.Background(), "PRAGMA foreign_keys = OFF"); err != nil {
		return fmt.Errorf("disable foreign keys for open-ended search period migration: %w", err)
	}
	defer func() { _, _ = connection.ExecContext(context.Background(), "PRAGMA foreign_keys = ON") }()
	tx, err := connection.BeginTx(context.Background(), nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := migrateOpenEndedSearchPeriods(tx); err != nil {
		return err
	}
	if _, err := tx.Exec("INSERT INTO schema_migrations (version) VALUES (?)", version); err != nil {
		return fmt.Errorf("record migration: %w", err)
	}
	return tx.Commit()
}

// applyForeignKeyOffMigration runs a schema migration that rebuilds a table other
// tables reference by foreign key, following the same disable/rebuild/re-enable
// shape as applyWaitingStatusMigration and applyOpenEndedSearchPeriodMigration.
func applyForeignKeyOffMigration(db *sql.DB, version int) error {
	connection, err := db.Conn(context.Background())
	if err != nil {
		return err
	}
	defer func() { _ = connection.Close() }()
	if _, err := connection.ExecContext(context.Background(), "PRAGMA foreign_keys = OFF"); err != nil {
		return fmt.Errorf("disable foreign keys for schema migration %d: %w", version, err)
	}
	defer func() { _, _ = connection.ExecContext(context.Background(), "PRAGMA foreign_keys = ON") }()
	tx, err := connection.BeginTx(context.Background(), nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := runSchemaMigration(tx, version); err != nil {
		return err
	}
	if _, err := tx.Exec("INSERT INTO schema_migrations (version) VALUES (?)", version); err != nil {
		return fmt.Errorf("record migration: %w", err)
	}
	return tx.Commit()
}

func migrateOpenEndedSearchPeriods(executor schemaExecutor) error {
	statements := []struct{ sql, description string }{
		{`CREATE TABLE search_periods_new (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
			start_date TEXT NOT NULL,
			end_date TEXT NOT NULL DEFAULT '',
			created_at INTEGER NOT NULL DEFAULT (unixepoch()),
			updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
			CHECK (end_date = '' OR start_date <= end_date)
		)`, "create search periods table with optional end date"},
		{"INSERT INTO search_periods_new (id, name, start_date, end_date, created_at, updated_at) SELECT id, name, start_date, end_date, created_at, updated_at FROM search_periods", "copy search periods"},
		{"DROP TABLE search_periods", "replace search periods table"},
		{"ALTER TABLE search_periods_new RENAME TO search_periods", "rename search periods table"},
	}
	for _, statement := range statements {
		if err := executeMigrationSQL(executor, statement.sql, statement.description); err != nil {
			return err
		}
	}
	return nil
}

func applyWaitingStatusMigration(db *sql.DB, version int) error {
	connection, err := db.Conn(context.Background())
	if err != nil {
		return err
	}
	defer func() { _ = connection.Close() }()
	if _, err := connection.ExecContext(context.Background(), "PRAGMA foreign_keys = OFF"); err != nil {
		return fmt.Errorf("disable foreign keys for waiting status migration: %w", err)
	}
	defer func() { _, _ = connection.ExecContext(context.Background(), "PRAGMA foreign_keys = ON") }()
	tx, err := connection.BeginTx(context.Background(), nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := runSchemaMigration(tx, version); err != nil {
		return err
	}
	if _, err := tx.Exec("INSERT INTO schema_migrations (version) VALUES (?)", version); err != nil {
		return fmt.Errorf("record migration: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	return nil
}

func runSchemaMigration(executor schemaExecutor, version int) error {
	switch version {
	case 1:
		return applyInitialSchemaMigration(executor)
	}
	return runLaterSchemaMigration(executor, version)
}

func runLaterSchemaMigration(executor schemaExecutor, version int) error {
	if version >= 2 && version <= 3 {
		return runConstraintSchemaMigration(executor, version)
	}
	if version >= 4 && version <= 6 {
		return runJobColumnsMigration(executor, version)
	}
	if version >= 7 && version <= 9 {
		return runDataSchemaMigration(executor, version)
	}
	return runFinalSchemaMigration(executor, version)
}

func runFinalSchemaMigration(executor schemaExecutor, version int) error {
	if version >= 25 {
		return runBackupScheduleSchemaMigration(executor, version)
	}
	if version >= 17 {
		return runAuthSchemaMigration(executor, version)
	}
	switch version {
	case 10:
		return migrateJobStatusChangedAt(executor)
	case 11:
		return migrateJobProcessDates(executor)
	case 12:
		return migrateSearchPeriods(executor)
	case 14:
		return migrateJobActivity(executor)
	case 15:
		return migrateJobApplicationURL(executor)
	case 16:
		return migrateJobHistory(executor)
	default:
		return fmt.Errorf("unknown migration version %d", version)
	}
}

// runAuthSchemaMigration dispatches the mandatory-Google-Sign-In migrations
// (v17-24), kept separate from runFinalSchemaMigration purely to stay under
// this codebase's cyclomatic complexity limit.
func runAuthSchemaMigration(executor schemaExecutor, version int) error {
	switch version {
	case 17:
		return migrateUsersAuthTables(executor)
	case 18:
		return migrateUserScopedColumns(executor)
	case 19:
		return migrateTechnologiesPerUser(executor)
	case 20:
		return migrateTechnologyAliasesPerUser(executor)
	case 21:
		return migrateCVVersionsPerUser(executor)
	case 22:
		return migrateCVVersionSequencePerUser(executor)
	case 23:
		return migrateUserAvatarColumn(executor)
	case 24:
		return migrateAPITokens(executor)
	default:
		return fmt.Errorf("unknown migration version %d", version)
	}
}

// migrateUsersAuthTables adds the identity, session, and per-user Google Drive
// credential tables that back mandatory Google Sign-In.
func migrateUsersAuthTables(executor schemaExecutor) error {
	statements := []struct{ sql, description string }{
		{`CREATE TABLE IF NOT EXISTS users (
			id TEXT PRIMARY KEY,
			google_sub TEXT NOT NULL UNIQUE,
			email TEXT NOT NULL,
			name TEXT NOT NULL DEFAULT '',
			picture_url TEXT NOT NULL DEFAULT '',
			created_at INTEGER NOT NULL DEFAULT (unixepoch()),
			updated_at INTEGER NOT NULL DEFAULT (unixepoch())
		)`, "create users table"},
		{"CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)", "index users by email"},
		{`CREATE TABLE IF NOT EXISTS sessions (
			id TEXT PRIMARY KEY,
			user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			token_hash TEXT NOT NULL UNIQUE,
			created_at INTEGER NOT NULL DEFAULT (unixepoch()),
			expires_at INTEGER NOT NULL
		)`, "create sessions table"},
		{"CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)", "index sessions by user"},
		{"CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at)", "index sessions by expiry"},
		{`CREATE TABLE IF NOT EXISTS google_drive_accounts (
			user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
			credentials_encrypted BLOB NOT NULL,
			folder_id TEXT NOT NULL DEFAULT '',
			folder_name TEXT NOT NULL DEFAULT '',
			file_id TEXT NOT NULL DEFAULT '',
			backup_version INTEGER NOT NULL DEFAULT 0,
			previous_file_ids_json TEXT NOT NULL DEFAULT '[]',
			last_backup_at INTEGER NULL,
			last_status TEXT NOT NULL DEFAULT '',
			last_error TEXT NOT NULL DEFAULT '',
			updated_at INTEGER NOT NULL DEFAULT (unixepoch())
		)`, "create google drive accounts table"},
	}
	for _, statement := range statements {
		if err := executeMigrationSQL(executor, statement.sql, statement.description); err != nil {
			return err
		}
	}
	return nil
}

// migrateUserScopedColumns adds a nullable owning user_id to every table that
// does not already derive ownership by joining to jobs. NULL rows are legacy,
// pre-account data; ClaimUnownedData assigns them to the first signed-in user.
func migrateUserScopedColumns(executor schemaExecutor) error {
	for _, migration := range []columnMigration{
		{"jobs", "user_id", "ALTER TABLE jobs ADD COLUMN user_id TEXT NULL REFERENCES users(id) ON DELETE CASCADE"},
		{"search_periods", "user_id", "ALTER TABLE search_periods ADD COLUMN user_id TEXT NULL REFERENCES users(id) ON DELETE CASCADE"},
		{"job_technologies", "user_id", "ALTER TABLE job_technologies ADD COLUMN user_id TEXT NULL REFERENCES users(id) ON DELETE CASCADE"},
	} {
		exists, err := hasColumn(executor, migration.table, migration.column)
		if err != nil {
			return fmt.Errorf("inspect %s.%s: %w", migration.table, migration.column, err)
		}
		if !exists {
			if err := executeMigrationSQL(executor, migration.statement, "add "+migration.table+"."+migration.column); err != nil {
				return err
			}
		}
	}
	statements := []struct{ sql, description string }{
		{"CREATE INDEX IF NOT EXISTS idx_search_periods_user ON search_periods(user_id)", "index search periods by user"},
		{"CREATE INDEX IF NOT EXISTS idx_job_technologies_user ON job_technologies(user_id)", "index job technologies by user"},
	}
	for _, statement := range statements {
		if err := executeMigrationSQL(executor, statement.sql, statement.description); err != nil {
			return err
		}
	}
	return createJobsUserIndex(executor)
}

// createJobsUserIndex includes order_index when present. A handful of legacy
// upgrade paths reach this migration with a schema_migrations row set that
// predates version 1's order_index backfill; this index must not block them.
func createJobsUserIndex(executor schemaExecutor) error {
	hasOrderIndex, err := hasColumn(executor, "jobs", "order_index")
	if err != nil {
		return fmt.Errorf("inspect jobs.order_index: %w", err)
	}
	if hasOrderIndex {
		return executeMigrationSQL(executor, "CREATE INDEX IF NOT EXISTS idx_jobs_user ON jobs(user_id, status, order_index)", "index jobs by user")
	}
	return executeMigrationSQL(executor, "CREATE INDEX IF NOT EXISTS idx_jobs_user ON jobs(user_id, status)", "index jobs by user")
}

// migrateTechnologiesPerUser replaces the install-wide UNIQUE(normalized_name)
// with UNIQUE(user_id, normalized_name) so each user keeps an independent catalog.
func migrateTechnologiesPerUser(executor schemaExecutor) error {
	statements := []struct{ sql, description string }{
		{`CREATE TABLE technologies_new (
			id TEXT PRIMARY KEY,
			user_id TEXT NULL REFERENCES users(id) ON DELETE CASCADE,
			name TEXT NOT NULL,
			normalized_name TEXT NOT NULL,
			UNIQUE (user_id, normalized_name)
		)`, "create per-user technologies table"},
		{"INSERT INTO technologies_new (id, user_id, name, normalized_name) SELECT id, NULL, name, normalized_name FROM technologies", "copy technologies"},
		{"DROP TABLE technologies", "replace technologies table"},
		{"ALTER TABLE technologies_new RENAME TO technologies", "rename technologies table"},
		// Rows with no owner yet (NULL user_id) represent the single future
		// claimant's whole catalog, so they keep the old install-wide uniqueness
		// until a sign-in claims them; real per-user rows are unaffected, since a
		// row leaves this partial index the moment it gets a non-NULL user_id.
		{"CREATE UNIQUE INDEX IF NOT EXISTS idx_technologies_unclaimed_name ON technologies(normalized_name) WHERE user_id IS NULL", "keep unclaimed technology names unique"},
	}
	for _, statement := range statements {
		if err := executeMigrationSQL(executor, statement.sql, statement.description); err != nil {
			return err
		}
	}
	return nil
}

// migrateTechnologyAliasesPerUser mirrors migrateTechnologiesPerUser for aliases,
// denormalizing user_id from the parent technology so alias uniqueness can be
// scoped per user without a join.
func migrateTechnologyAliasesPerUser(executor schemaExecutor) error {
	statements := []struct{ sql, description string }{
		{`CREATE TABLE technology_aliases_new (
			technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,
			user_id TEXT NULL REFERENCES users(id) ON DELETE CASCADE,
			alias TEXT NOT NULL,
			normalized_alias TEXT NOT NULL,
			PRIMARY KEY (technology_id, normalized_alias),
			UNIQUE (user_id, normalized_alias)
		)`, "create per-user technology aliases table"},
		{`INSERT INTO technology_aliases_new (technology_id, user_id, alias, normalized_alias)
			SELECT a.technology_id, t.user_id, a.alias, a.normalized_alias
			FROM technology_aliases a JOIN technologies t ON t.id = a.technology_id`, "copy technology aliases"},
		{"DROP TABLE technology_aliases", "replace technology aliases table"},
		{"ALTER TABLE technology_aliases_new RENAME TO technology_aliases", "rename technology aliases table"},
		{"CREATE UNIQUE INDEX IF NOT EXISTS idx_technology_aliases_unclaimed_alias ON technology_aliases(normalized_alias) WHERE user_id IS NULL", "keep unclaimed technology aliases unique"},
	}
	for _, statement := range statements {
		if err := executeMigrationSQL(executor, statement.sql, statement.description); err != nil {
			return err
		}
	}
	return nil
}

// migrateCVVersionsPerUser replaces the install-wide UNIQUE(version) with
// UNIQUE(user_id, version) so each user's CV library numbers independently.
func migrateCVVersionsPerUser(executor schemaExecutor) error {
	statements := []struct{ sql, description string }{
		{`CREATE TABLE cv_versions_new (
			id TEXT PRIMARY KEY,
			user_id TEXT NULL REFERENCES users(id) ON DELETE CASCADE,
			version INTEGER NOT NULL CHECK (version > 0),
			original_name TEXT NOT NULL,
			stored_filename TEXT NOT NULL,
			file_size INTEGER NOT NULL CHECK (file_size >= 0),
			mime_type TEXT NOT NULL DEFAULT 'application/pdf',
			sha256 TEXT NOT NULL,
			uploaded_at INTEGER NOT NULL,
			UNIQUE (user_id, version)
		)`, "create per-user cv versions table"},
		{`INSERT INTO cv_versions_new (id, user_id, version, original_name, stored_filename, file_size, mime_type, sha256, uploaded_at)
			SELECT id, NULL, version, original_name, stored_filename, file_size, mime_type, sha256, uploaded_at FROM cv_versions`, "copy cv versions"},
		{"DROP TABLE cv_versions", "replace cv versions table"},
		{"ALTER TABLE cv_versions_new RENAME TO cv_versions", "rename cv versions table"},
		{"CREATE INDEX IF NOT EXISTS idx_cv_versions_user_version ON cv_versions(user_id, version DESC)", "index cv versions by user"},
		{"CREATE UNIQUE INDEX IF NOT EXISTS idx_cv_versions_unclaimed_version ON cv_versions(version) WHERE user_id IS NULL", "keep unclaimed cv versions unique"},
	}
	for _, statement := range statements {
		if err := executeMigrationSQL(executor, statement.sql, statement.description); err != nil {
			return err
		}
	}
	return nil
}

// migrateCVVersionSequencePerUser replaces the single-row sequence counter
// (CHECK (id = 1)) with one row per user. No data carries forward: a fresh
// user's sequence is lazily created starting at 1 by GetNextCVVersion, and
// ClaimUnownedData advances it past any legacy CV versions it adopts.
func migrateCVVersionSequencePerUser(executor schemaExecutor) error {
	statements := []struct{ sql, description string }{
		{`CREATE TABLE cv_version_sequence_new (
			user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
			next_version INTEGER NOT NULL CHECK (next_version > 0)
		)`, "create per-user cv version sequence table"},
		{"DROP TABLE cv_version_sequence", "replace cv version sequence table"},
		{"ALTER TABLE cv_version_sequence_new RENAME TO cv_version_sequence", "rename cv version sequence table"},
	}
	for _, statement := range statements {
		if err := executeMigrationSQL(executor, statement.sql, statement.description); err != nil {
			return err
		}
	}
	return nil
}

// migrateUserAvatarColumn adds the custom-profile-picture columns. avatar_path
// is empty when the user has no custom avatar (the frontend then falls back
// to their Google photo, then to a fallback initial). avatar_updated_at is
// written only by AuthService.SaveAvatar/RemoveAvatar and backs the
// avatar_url cache-busting query param — deliberately not users.updated_at,
// which changes on every Google sign-in regardless of whether the avatar did.
func migrateUserAvatarColumn(executor schemaExecutor) error {
	pathExists, err := hasColumn(executor, "users", "avatar_path")
	if err != nil {
		return fmt.Errorf("inspect users.avatar_path: %w", err)
	}
	if !pathExists {
		if err := executeMigrationSQL(executor, "ALTER TABLE users ADD COLUMN avatar_path TEXT NOT NULL DEFAULT ''", "add users.avatar_path"); err != nil {
			return err
		}
	}
	updatedAtExists, err := hasColumn(executor, "users", "avatar_updated_at")
	if err != nil {
		return fmt.Errorf("inspect users.avatar_updated_at: %w", err)
	}
	if updatedAtExists {
		return nil
	}
	return executeMigrationSQL(executor, "ALTER TABLE users ADD COLUMN avatar_updated_at INTEGER NOT NULL DEFAULT 0", "add users.avatar_updated_at")
}

// migrateAPITokens adds personal API tokens, which authenticate scripts and
// MCP clients as their owning user. Only a SHA-256 hash of each token is
// stored, and every token expires.
func migrateAPITokens(executor schemaExecutor) error {
	statements := []struct{ sql, description string }{
		{`CREATE TABLE IF NOT EXISTS api_tokens (
			id TEXT PRIMARY KEY,
			user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			name TEXT NOT NULL DEFAULT '',
			token_hash TEXT NOT NULL UNIQUE,
			created_at INTEGER NOT NULL DEFAULT (unixepoch()),
			last_used_at INTEGER NULL,
			expires_at INTEGER NOT NULL
		)`, "create api tokens table"},
		{"CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens(user_id)", "index api tokens by user"},
	}
	for _, statement := range statements {
		if err := executeMigrationSQL(executor, statement.sql, statement.description); err != nil {
			return err
		}
	}
	return nil
}

// runBackupScheduleSchemaMigration dispatches migrations from v25 on, which
// started with scheduled Google Drive backups.
func runBackupScheduleSchemaMigration(executor schemaExecutor, version int) error {
	if version == 25 {
		return migrateBackupSchedules(executor)
	}
	return fmt.Errorf("unknown migration version %d", version)
}

// migrateBackupSchedules adds each account's automatic Drive backup schedule.
// It is a separate table rather than columns on google_drive_accounts because
// revoking Google access deletes that row, while the schedule is a preference
// that should survive signing in again. Accounts without a row are Off, so
// existing installations keep backing up only on job changes.
func migrateBackupSchedules(executor schemaExecutor) error {
	statements := []struct{ sql, description string }{
		{`CREATE TABLE IF NOT EXISTS backup_schedules (
			user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
			frequency TEXT NOT NULL DEFAULT 'off' CHECK (frequency IN ('off', 'daily', 'weekly')),
			weekday INTEGER NOT NULL DEFAULT 1 CHECK (weekday BETWEEN 0 AND 6),
			minute_of_day INTEGER NOT NULL DEFAULT 540 CHECK (minute_of_day BETWEEN 0 AND 1439),
			time_zone TEXT NOT NULL DEFAULT 'UTC' CHECK (length(time_zone) BETWEEN 1 AND 64),
			next_run_at INTEGER NULL,
			last_run_at INTEGER NULL,
			last_run_result TEXT NOT NULL DEFAULT '',
			updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
			CHECK ((frequency = 'off') = (next_run_at IS NULL))
		)`, "create backup schedules table"},
		{"CREATE INDEX IF NOT EXISTS idx_backup_schedules_due ON backup_schedules(next_run_at) WHERE next_run_at IS NOT NULL", "index backup schedules by next run"},
	}
	for _, statement := range statements {
		if err := executeMigrationSQL(executor, statement.sql, statement.description); err != nil {
			return err
		}
	}
	return nil
}

func migrateJobHistory(executor schemaExecutor) error {
	if err := executeMigrationSQL(executor, `CREATE TABLE IF NOT EXISTS job_history (
		id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
		job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
		occurred_at INTEGER NOT NULL,
		action TEXT NOT NULL
	)`, "create job history table"); err != nil {
		return err
	}
	if err := executeMigrationSQL(executor, "CREATE INDEX IF NOT EXISTS idx_job_history_job_time ON job_history(job_id, occurred_at DESC, id)", "index job history"); err != nil {
		return err
	}
	return executeMigrationSQL(executor, jobHistoryTriggersSQL, "track job history")
}

const jobHistoryTriggersSQL = `
CREATE TRIGGER IF NOT EXISTS record_job_created
AFTER INSERT ON jobs
BEGIN
	INSERT INTO job_history (job_id, occurred_at, action) VALUES (NEW.id, NEW.created_at, 'created');
END;
CREATE TRIGGER IF NOT EXISTS record_job_status_history
AFTER UPDATE OF status ON jobs
WHEN OLD.status <> NEW.status
BEGIN
	INSERT INTO job_history (job_id, occurred_at, action) VALUES (NEW.id, unixepoch(), 'moved to ' || NEW.status);
END;
CREATE TRIGGER IF NOT EXISTS record_job_company_history
AFTER UPDATE OF company_name ON jobs WHEN OLD.company_name <> NEW.company_name
BEGIN INSERT INTO job_history (job_id, occurred_at, action) VALUES (NEW.id, unixepoch(), 'changed company'); END;
CREATE TRIGGER IF NOT EXISTS record_job_position_history
AFTER UPDATE OF position_title ON jobs WHEN OLD.position_title <> NEW.position_title
BEGIN INSERT INTO job_history (job_id, occurred_at, action) VALUES (NEW.id, unixepoch(), 'changed role'); END;
CREATE TRIGGER IF NOT EXISTS record_job_highlights_history
AFTER UPDATE OF keyword_note ON jobs WHEN OLD.keyword_note <> NEW.keyword_note
BEGIN INSERT INTO job_history (job_id, occurred_at, action) VALUES (NEW.id, unixepoch(), 'changed role highlights'); END;
CREATE TRIGGER IF NOT EXISTS record_job_description_history
AFTER UPDATE OF description ON jobs WHEN OLD.description <> NEW.description
BEGIN INSERT INTO job_history (job_id, occurred_at, action) VALUES (NEW.id, unixepoch(), 'changed job description'); END;
CREATE TRIGGER IF NOT EXISTS record_job_overview_history
AFTER UPDATE OF company_overview ON jobs WHEN OLD.company_overview <> NEW.company_overview
BEGIN INSERT INTO job_history (job_id, occurred_at, action) VALUES (NEW.id, unixepoch(), 'changed company and role overview'); END;
`

func migrateJobApplicationURL(executor schemaExecutor) error {
	exists, err := hasColumn(executor, "jobs", "application_url")
	if err != nil {
		return fmt.Errorf("inspect jobs.application_url: %w", err)
	}
	if !exists {
		if err := executeMigrationSQL(executor, "ALTER TABLE jobs ADD COLUMN application_url TEXT NULL", "add jobs.application_url"); err != nil {
			return err
		}
	}
	if err := executeMigrationSQL(executor, "DROP TRIGGER IF EXISTS touch_job_activity", "refresh job activity trigger"); err != nil {
		return err
	}
	return executeMigrationSQL(executor, jobActivityTriggersSQL, "track job application URL changes")
}

func migrateJobActivity(executor schemaExecutor) error {
	exists, err := hasColumn(executor, "jobs", "last_activity_at")
	if err != nil {
		return fmt.Errorf("inspect jobs.last_activity_at: %w", err)
	}
	if !exists {
		if err := executeMigrationSQL(executor, "ALTER TABLE jobs ADD COLUMN last_activity_at INTEGER NOT NULL DEFAULT 0", "add jobs.last_activity_at"); err != nil {
			return err
		}
	}
	if err := executeMigrationSQL(executor, "UPDATE jobs SET last_activity_at = unixepoch()", "give existing jobs inactivity grace period"); err != nil {
		return err
	}
	if err := executeMigrationSQL(executor, "CREATE INDEX IF NOT EXISTS idx_jobs_status_activity ON jobs(status, last_activity_at)", "index jobs by status and activity"); err != nil {
		return err
	}
	if err := executeMigrationSQL(executor, jobActivityTriggersSQL, "track job and related record activity"); err != nil {
		return err
	}
	technologyTableExists, err := hasTable(executor, "job_technologies")
	if err != nil {
		return err
	}
	if technologyTableExists {
		return executeMigrationSQL(executor, jobTechnologyActivityTriggersSQL, "track job technology changes")
	}
	return nil
}

func hasTable(executor schemaExecutor, table string) (bool, error) {
	rows, err := executor.Query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`, table)
	if err != nil {
		return false, err
	}
	defer func() { _ = rows.Close() }()
	return rows.Next(), rows.Err()
}

const jobActivityTriggersSQL = `
CREATE TRIGGER IF NOT EXISTS touch_job_activity
AFTER UPDATE OF company_name, position_title, salary_type, salary_min, salary_max,
    salary_currency, recruiter_type, recruiter_name, recruiter_agency, recruiter_contact,
    interviewers_json, job_post_url, application_url, avatar_seed, keyword_note, description, company_overview,
    company_domain, interview_notes, reasons_to_change, experience_notes, expected_salary,
    work_arrangement, employment_type, is_referral, order_index, application_sent_date,
    recruiter_first_contact_date, cv_version_id, search_period_id ON jobs
WHEN NEW.company_name IS NOT OLD.company_name OR NEW.position_title IS NOT OLD.position_title
  OR NEW.salary_type IS NOT OLD.salary_type
  OR NEW.salary_min IS NOT OLD.salary_min OR NEW.salary_max IS NOT OLD.salary_max
  OR NEW.salary_currency IS NOT OLD.salary_currency OR NEW.recruiter_type IS NOT OLD.recruiter_type
  OR NEW.recruiter_name IS NOT OLD.recruiter_name OR NEW.recruiter_agency IS NOT OLD.recruiter_agency
  OR NEW.recruiter_contact IS NOT OLD.recruiter_contact OR NEW.interviewers_json IS NOT OLD.interviewers_json
  OR NEW.job_post_url IS NOT OLD.job_post_url OR NEW.application_url IS NOT OLD.application_url OR NEW.avatar_seed IS NOT OLD.avatar_seed
  OR NEW.keyword_note IS NOT OLD.keyword_note OR NEW.description IS NOT OLD.description
  OR NEW.company_overview IS NOT OLD.company_overview OR NEW.company_domain IS NOT OLD.company_domain
  OR NEW.interview_notes IS NOT OLD.interview_notes OR NEW.reasons_to_change IS NOT OLD.reasons_to_change
  OR NEW.experience_notes IS NOT OLD.experience_notes OR NEW.expected_salary IS NOT OLD.expected_salary
  OR NEW.work_arrangement IS NOT OLD.work_arrangement OR NEW.employment_type IS NOT OLD.employment_type
  OR NEW.is_referral IS NOT OLD.is_referral OR NEW.order_index IS NOT OLD.order_index
  OR NEW.application_sent_date IS NOT OLD.application_sent_date
  OR NEW.recruiter_first_contact_date IS NOT OLD.recruiter_first_contact_date
  OR NEW.cv_version_id IS NOT OLD.cv_version_id OR NEW.search_period_id IS NOT OLD.search_period_id
BEGIN
    UPDATE jobs SET last_activity_at = unixepoch() WHERE id = NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS touch_job_activity_on_stage_insert AFTER INSERT ON stages
BEGIN UPDATE jobs SET last_activity_at = unixepoch() WHERE id = NEW.job_id; END;
CREATE TRIGGER IF NOT EXISTS touch_job_activity_on_stage_update AFTER UPDATE ON stages
WHEN NEW.job_id IS NOT OLD.job_id OR NEW.order_index IS NOT OLD.order_index OR NEW.stage_type IS NOT OLD.stage_type
  OR NEW.custom_title IS NOT OLD.custom_title OR NEW.description IS NOT OLD.description OR NEW.status IS NOT OLD.status
  OR NEW.scheduled_at IS NOT OLD.scheduled_at OR NEW.meeting_date IS NOT OLD.meeting_date
  OR NEW.meeting_time IS NOT OLD.meeting_time OR NEW.meeting_url IS NOT OLD.meeting_url
  OR NEW.meeting_type IS NOT OLD.meeting_type OR NEW.notes IS NOT OLD.notes
  OR NEW.recruiter_name IS NOT OLD.recruiter_name OR NEW.recruiter_type IS NOT OLD.recruiter_type
  OR NEW.recruiter_agency IS NOT OLD.recruiter_agency OR NEW.recruiter_contact IS NOT OLD.recruiter_contact
  OR NEW.interviewers_json IS NOT OLD.interviewers_json
BEGIN
    UPDATE jobs SET last_activity_at = unixepoch() WHERE id IN (OLD.job_id, NEW.job_id);
END;
CREATE TRIGGER IF NOT EXISTS touch_job_activity_on_stage_delete AFTER DELETE ON stages
BEGIN UPDATE jobs SET last_activity_at = unixepoch() WHERE id = OLD.job_id; END;
CREATE TRIGGER IF NOT EXISTS touch_job_activity_on_question_insert AFTER INSERT ON stage_questions
BEGIN UPDATE jobs SET last_activity_at = unixepoch() WHERE id = (SELECT job_id FROM stages WHERE id = NEW.stage_id); END;
CREATE TRIGGER IF NOT EXISTS touch_job_activity_on_question_update AFTER UPDATE ON stage_questions
WHEN NEW.stage_id IS NOT OLD.stage_id OR NEW.order_index IS NOT OLD.order_index OR NEW.question IS NOT OLD.question
  OR NEW.answer_notes IS NOT OLD.answer_notes OR NEW.is_asked IS NOT OLD.is_asked
BEGIN
    UPDATE jobs SET last_activity_at = unixepoch()
    WHERE id IN (SELECT job_id FROM stages WHERE id IN (OLD.stage_id, NEW.stage_id));
END;
CREATE TRIGGER IF NOT EXISTS touch_job_activity_on_question_delete AFTER DELETE ON stage_questions
BEGIN UPDATE jobs SET last_activity_at = unixepoch() WHERE id = (SELECT job_id FROM stages WHERE id = OLD.stage_id); END;
CREATE TRIGGER IF NOT EXISTS touch_job_activity_on_attachment_insert AFTER INSERT ON attachments
BEGIN UPDATE jobs SET last_activity_at = unixepoch() WHERE id = NEW.job_id; END;
CREATE TRIGGER IF NOT EXISTS touch_job_activity_on_attachment_update AFTER UPDATE ON attachments
WHEN NEW.job_id IS NOT OLD.job_id OR NEW.stage_id IS NOT OLD.stage_id OR NEW.original_name IS NOT OLD.original_name
  OR NEW.stored_filename IS NOT OLD.stored_filename OR NEW.file_size IS NOT OLD.file_size OR NEW.mime_type IS NOT OLD.mime_type
BEGIN UPDATE jobs SET last_activity_at = unixepoch() WHERE id IN (OLD.job_id, NEW.job_id); END;
CREATE TRIGGER IF NOT EXISTS touch_job_activity_on_attachment_delete AFTER DELETE ON attachments
BEGIN UPDATE jobs SET last_activity_at = unixepoch() WHERE id = OLD.job_id; END;
`

const jobTechnologyActivityTriggersSQL = `
CREATE TRIGGER IF NOT EXISTS touch_job_activity_on_technology_insert AFTER INSERT ON job_technologies
BEGIN UPDATE jobs SET last_activity_at = unixepoch() WHERE id = NEW.job_id; END;
CREATE TRIGGER IF NOT EXISTS touch_job_activity_on_technology_delete AFTER DELETE ON job_technologies
BEGIN UPDATE jobs SET last_activity_at = unixepoch() WHERE id = OLD.job_id; END;
`

func migrateSearchPeriods(executor schemaExecutor) error {
	statements := []struct{ sql, description string }{
		{`CREATE TABLE search_periods (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
			start_date TEXT NOT NULL,
			end_date TEXT NOT NULL,
			created_at INTEGER NOT NULL DEFAULT (unixepoch()),
			updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
			CHECK (start_date <= end_date)
		)`, "create search periods table"},
		{"ALTER TABLE jobs ADD COLUMN search_period_id TEXT NULL REFERENCES search_periods(id) ON DELETE SET NULL", "add jobs.search_period_id"},
		{"CREATE INDEX idx_jobs_search_period ON jobs(search_period_id)", "index jobs by search period"},
	}
	for _, statement := range statements {
		if err := executeMigrationSQL(executor, statement.sql, statement.description); err != nil {
			return err
		}
	}
	return nil
}

func runConstraintSchemaMigration(executor schemaExecutor, version int) error {
	if version == 2 {
		return executeMigrationSQL(executor, attachmentOwnershipTriggersSQL, "create attachment ownership triggers")
	}
	return executeMigrationSQL(executor, meetingTypeConstraintsSQL, "constrain meeting types")
}

func runJobColumnsMigration(executor schemaExecutor, version int) error {
	switch version {
	case 4:
		return ensurePreparationColumns(executor)
	case 5:
		return ensureWorkArrangementColumns(executor)
	default:
		return ensureEmploymentTypeColumn(executor)
	}
}

func runDataSchemaMigration(executor schemaExecutor, version int) error {
	switch version {
	case 7:
		return migrateCVLibrary(executor)
	case 8:
		return migrateTechnologyCatalog(executor)
	default:
		return migrateJobWaitingStatus(executor)
	}
}

func migrateJobProcessDates(executor schemaExecutor) error {
	for _, column := range []string{"application_sent_date", "recruiter_first_contact_date"} {
		exists, err := hasColumn(executor, "jobs", column)
		if err != nil {
			return fmt.Errorf("inspect jobs.%s: %w", column, err)
		}
		if exists {
			continue
		}
		statement := fmt.Sprintf("ALTER TABLE jobs ADD COLUMN %s TEXT NULL", column)
		if err := executeMigrationSQL(executor, statement, "add jobs."+column); err != nil {
			return err
		}
	}
	return nil
}

func migrateJobStatusChangedAt(executor schemaExecutor) error {
	exists, err := hasColumn(executor, "jobs", "status_changed_at")
	if err != nil {
		return fmt.Errorf("inspect jobs.status_changed_at: %w", err)
	}
	if !exists {
		if err := executeMigrationSQL(executor, "ALTER TABLE jobs ADD COLUMN status_changed_at INTEGER NOT NULL DEFAULT 0", "add jobs.status_changed_at"); err != nil {
			return err
		}
	}
	updatedAtExists, err := hasColumn(executor, "jobs", "updated_at")
	if err != nil {
		return fmt.Errorf("inspect jobs.updated_at: %w", err)
	}
	if updatedAtExists {
		if err := executeMigrationSQL(executor, "UPDATE jobs SET status_changed_at = updated_at WHERE status_changed_at = 0", "initialize job status timestamps"); err != nil {
			return err
		}
	}
	return executeMigrationSQL(executor, `CREATE TRIGGER IF NOT EXISTS update_job_status_changed_at
AFTER UPDATE OF status ON jobs
WHEN NEW.status <> OLD.status
BEGIN
    UPDATE jobs SET status_changed_at = unixepoch() WHERE id = NEW.id;
END`, "track job status changes")
}

// jobsWithWaitingTableSQL creates the replacement jobs table whose status check allows 'waiting'.
const jobsWithWaitingTableSQL = `CREATE TABLE jobs_with_waiting (
			id TEXT PRIMARY KEY,
			company_name TEXT NOT NULL DEFAULT 'Unknown',
			position_title TEXT NOT NULL,
			status TEXT NOT NULL CHECK (status IN ('waiting', 'ongoing', 'accepted', 'rejected')),
			salary_type TEXT NOT NULL CHECK (salary_type IN ('limited', 'no_min', 'no_max', 'unknown')),
			salary_min INTEGER NULL,
			salary_max INTEGER NULL,
			salary_currency TEXT NOT NULL DEFAULT 'EUR',
			recruiter_type TEXT NOT NULL DEFAULT 'none' CHECK (recruiter_type IN ('internal', 'external', 'none')),
			recruiter_name TEXT NULL,
			recruiter_agency TEXT NULL,
			recruiter_contact TEXT NULL,
			interviewers_json TEXT NOT NULL DEFAULT '[]',
			job_post_url TEXT NULL,
			avatar_seed TEXT NOT NULL,
			keyword_note TEXT NOT NULL DEFAULT '' CHECK (length(keyword_note) <= 100),
			description TEXT NOT NULL DEFAULT '',
			company_overview TEXT NOT NULL DEFAULT '',
			company_domain TEXT NULL,
			interview_notes TEXT NOT NULL DEFAULT '',
			reasons_to_change TEXT NOT NULL DEFAULT '',
			experience_notes TEXT NOT NULL DEFAULT '',
			expected_salary TEXT NOT NULL DEFAULT '',
			work_arrangement TEXT NOT NULL DEFAULT 'unknown' CHECK (work_arrangement IN ('unknown', 'remote', 'hybrid', 'on_site')),
			employment_type TEXT NOT NULL DEFAULT 'unknown' CHECK (employment_type IN ('unknown', 'permanent', 'b2b', 'permanent_b2b')),
			is_referral INTEGER NOT NULL DEFAULT 0 CHECK (is_referral IN (0, 1)),
			order_index INTEGER NOT NULL DEFAULT 0,
			status_changed_at INTEGER NOT NULL DEFAULT 0,
			application_sent_date TEXT NULL,
			recruiter_first_contact_date TEXT NULL,
			created_at INTEGER NOT NULL DEFAULT (unixepoch()),
			updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
			cv_version_id TEXT NULL REFERENCES cv_versions(id) ON DELETE RESTRICT,
			CHECK (salary_min IS NULL OR salary_max IS NULL OR salary_min <= salary_max)
		)`

// copyJobsToWaitingTableSQL copies every job row into the replacement table.
const copyJobsToWaitingTableSQL = `INSERT INTO jobs_with_waiting (
			id, company_name, position_title, status, salary_type, salary_min, salary_max,
			salary_currency, recruiter_type, recruiter_name, recruiter_agency, recruiter_contact,
			interviewers_json, job_post_url, avatar_seed, keyword_note, description, company_overview,
			company_domain, interview_notes, reasons_to_change, experience_notes, expected_salary,
			work_arrangement, employment_type, is_referral, order_index, status_changed_at,
			application_sent_date, recruiter_first_contact_date, created_at, updated_at, cv_version_id
		)
		SELECT id, company_name, position_title, status, salary_type, salary_min, salary_max,
			salary_currency, recruiter_type, recruiter_name, recruiter_agency, recruiter_contact,
			interviewers_json, job_post_url, avatar_seed, keyword_note, description, company_overview,
			company_domain, interview_notes, reasons_to_change, experience_notes, expected_salary,
			work_arrangement, employment_type, is_referral, order_index, status_changed_at,
			application_sent_date, recruiter_first_contact_date, created_at, updated_at, cv_version_id
		FROM jobs`

// jobWaitingStatusRebuildStatements rebuilds the jobs table so its status check allows 'waiting', then restores the
// triggers and indexes that the rebuild drops.
var jobWaitingStatusRebuildStatements = []string{
	`DROP TRIGGER IF EXISTS validate_employment_type_insert`,
	`DROP TRIGGER IF EXISTS validate_employment_type_update`,
	`DROP TRIGGER IF EXISTS validate_work_arrangement_insert`,
	`DROP TRIGGER IF EXISTS validate_work_arrangement_update`,
	`DROP TRIGGER IF EXISTS validate_jobs_insert`,
	`DROP TRIGGER IF EXISTS validate_jobs_update`,
	jobsWithWaitingTableSQL,
	copyJobsToWaitingTableSQL,
	`DROP TABLE jobs`,
	`ALTER TABLE jobs_with_waiting RENAME TO jobs`,
	employmentTypeConstraintsSQL,
	workArrangementConstraintsSQL,
	schemaIndexesSQL,
	`CREATE INDEX IF NOT EXISTS idx_jobs_status_order ON jobs(status, order_index, updated_at DESC, created_at DESC)`,
	`CREATE INDEX IF NOT EXISTS idx_jobs_order_updated ON jobs(order_index, updated_at DESC, created_at DESC)`,
}

func migrateJobWaitingStatus(executor schemaExecutor) error {
	hasStatus, err := hasColumn(executor, "jobs", "status")
	if err != nil {
		return fmt.Errorf("inspect jobs.status: %w", err)
	}
	if !hasStatus {
		return executeMigrationSQL(executor, `ALTER TABLE jobs ADD COLUMN status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'ongoing', 'accepted', 'rejected'))`, "add waiting job status")
	}
	for _, statement := range jobWaitingStatusRebuildStatements {
		if err := executeMigrationSQL(executor, statement, "allow waiting job status"); err != nil {
			return err
		}
	}
	return nil
}

func migrateTechnologyCatalog(executor schemaExecutor) error {
	statements := []string{
		`CREATE TABLE IF NOT EXISTS technologies (id TEXT PRIMARY KEY, name TEXT NOT NULL, normalized_name TEXT NOT NULL UNIQUE)`,
		`CREATE TABLE IF NOT EXISTS technology_aliases (technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE, alias TEXT NOT NULL, normalized_alias TEXT NOT NULL UNIQUE, PRIMARY KEY (technology_id, normalized_alias))`,
		`CREATE TABLE IF NOT EXISTS job_technologies (job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, technology_id TEXT NOT NULL REFERENCES technologies(id) ON DELETE RESTRICT, PRIMARY KEY (job_id, technology_id))`,
		`CREATE INDEX IF NOT EXISTS idx_job_technologies_technology ON job_technologies(technology_id, job_id)`,
	}
	for _, statement := range statements {
		if err := executeMigrationSQL(executor, statement, "create technology catalog"); err != nil {
			return err
		}
	}
	return nil
}

func executeMigrationSQL(executor schemaExecutor, statement, operation string) error {
	if _, err := executor.Exec(statement); err != nil {
		return fmt.Errorf("%s: %w", operation, err)
	}
	return nil
}

func migrateCVLibrary(executor schemaExecutor) error {
	if err := executeMigrationSQL(executor, `CREATE TABLE IF NOT EXISTS cv_versions (
			id TEXT PRIMARY KEY,
			version INTEGER NOT NULL UNIQUE CHECK (version > 0),
			original_name TEXT NOT NULL,
			stored_filename TEXT NOT NULL,
			file_size INTEGER NOT NULL CHECK (file_size >= 0),
			mime_type TEXT NOT NULL DEFAULT 'application/pdf',
			sha256 TEXT NOT NULL,
			uploaded_at INTEGER NOT NULL
		)`, "create CV versions table"); err != nil {
		return err
	}
	sequenceSQL := `CREATE TABLE IF NOT EXISTS cv_version_sequence (id INTEGER PRIMARY KEY CHECK (id = 1), next_version INTEGER NOT NULL CHECK (next_version > 0)); INSERT INTO cv_version_sequence (id, next_version) VALUES (1, 1) ON CONFLICT(id) DO NOTHING;`
	if err := executeMigrationSQL(executor, sequenceSQL, "create CV version sequence"); err != nil {
		return err
	}
	if err := addCVVersionJobReference(executor); err != nil {
		return err
	}
	return executeMigrationSQL(executor, "CREATE INDEX IF NOT EXISTS idx_cv_versions_version ON cv_versions(version DESC)", "index CV versions")
}

func addCVVersionJobReference(executor schemaExecutor) error {
	exists, err := hasColumn(executor, "jobs", "cv_version_id")
	if err != nil {
		return fmt.Errorf("inspect jobs.cv_version_id: %w", err)
	}
	if exists {
		return nil
	}
	return executeMigrationSQL(executor, "ALTER TABLE jobs ADD COLUMN cv_version_id TEXT NULL REFERENCES cv_versions(id) ON DELETE RESTRICT", "add jobs.cv_version_id")
}

func ensureEmploymentTypeColumn(executor schemaExecutor) error {
	exists, err := hasColumn(executor, "jobs", "employment_type")
	if err != nil {
		return fmt.Errorf("inspect jobs.employment_type: %w", err)
	}
	if !exists {
		if _, err := executor.Exec("ALTER TABLE jobs ADD COLUMN employment_type TEXT NOT NULL DEFAULT 'unknown'"); err != nil {
			return fmt.Errorf("add jobs.employment_type: %w", err)
		}
	}
	if _, err := executor.Exec(employmentTypeConstraintsSQL); err != nil {
		return fmt.Errorf("constrain employment types: %w", err)
	}
	return nil
}

const employmentTypeConstraintsSQL = `
UPDATE jobs SET employment_type = 'unknown'
WHERE employment_type IS NULL OR employment_type NOT IN ('unknown', 'permanent', 'b2b', 'permanent_b2b');
CREATE TRIGGER IF NOT EXISTS validate_employment_type_insert
BEFORE INSERT ON jobs
WHEN NEW.employment_type IS NULL OR NEW.employment_type NOT IN ('unknown', 'permanent', 'b2b', 'permanent_b2b')
BEGIN
    SELECT RAISE(ABORT, 'invalid job employment type');
END;
CREATE TRIGGER IF NOT EXISTS validate_employment_type_update
BEFORE UPDATE OF employment_type ON jobs
WHEN NEW.employment_type IS NULL OR NEW.employment_type NOT IN ('unknown', 'permanent', 'b2b', 'permanent_b2b')
BEGIN
    SELECT RAISE(ABORT, 'invalid job employment type');
END;
`

func applyInitialSchemaMigration(executor schemaExecutor) error {
	if err := ensureLegacyColumns(executor); err != nil {
		return err
	}
	if _, err := executor.Exec(schemaIndexesSQL); err != nil {
		return fmt.Errorf("create indexes: %w", err)
	}
	return nil
}

func ensureWorkArrangementColumns(executor schemaExecutor) error {
	exists, err := hasColumn(executor, "jobs", "work_arrangement")
	if err != nil {
		return fmt.Errorf("inspect jobs.work_arrangement: %w", err)
	}
	if !exists {
		if _, err := executor.Exec("ALTER TABLE jobs ADD COLUMN work_arrangement TEXT NOT NULL DEFAULT 'unknown'"); err != nil {
			return fmt.Errorf("add jobs.work_arrangement: %w", err)
		}
	}
	if _, err := executor.Exec(workArrangementConstraintsSQL); err != nil {
		return fmt.Errorf("constrain work arrangements: %w", err)
	}
	return nil
}

const workArrangementConstraintsSQL = `
UPDATE jobs SET work_arrangement = 'unknown'
WHERE work_arrangement IS NULL OR work_arrangement NOT IN ('unknown', 'remote', 'hybrid', 'on_site');
CREATE TRIGGER IF NOT EXISTS validate_work_arrangement_insert
BEFORE INSERT ON jobs
WHEN NEW.work_arrangement IS NULL OR NEW.work_arrangement NOT IN ('unknown', 'remote', 'hybrid', 'on_site')
BEGIN
    SELECT RAISE(ABORT, 'invalid job work arrangement');
END;
CREATE TRIGGER IF NOT EXISTS validate_work_arrangement_update
BEFORE UPDATE OF work_arrangement ON jobs
WHEN NEW.work_arrangement IS NULL OR NEW.work_arrangement NOT IN ('unknown', 'remote', 'hybrid', 'on_site')
BEGIN
    SELECT RAISE(ABORT, 'invalid job work arrangement');
END;
`

func ensurePreparationColumns(executor schemaExecutor) error {
	for _, migration := range []columnMigration{
		{"jobs", "experience_notes", "ALTER TABLE jobs ADD COLUMN experience_notes TEXT NOT NULL DEFAULT ''"},
		{"jobs", "expected_salary", "ALTER TABLE jobs ADD COLUMN expected_salary TEXT NOT NULL DEFAULT ''"},
	} {
		exists, err := hasColumn(executor, migration.table, migration.column)
		if err != nil {
			return fmt.Errorf("inspect %s.%s: %w", migration.table, migration.column, err)
		}
		if !exists {
			if _, err := executor.Exec(migration.statement); err != nil {
				return fmt.Errorf("add %s.%s: %w", migration.table, migration.column, err)
			}
		}
	}
	return nil
}

const attachmentOwnershipTriggersSQL = `
-- Preserve the job-level attachment while detaching any invalid legacy stage link.
UPDATE attachments
SET stage_id = NULL
WHERE stage_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM stages WHERE id = attachments.stage_id AND job_id = attachments.job_id);
CREATE TRIGGER IF NOT EXISTS validate_attachment_stage_owner_insert
BEFORE INSERT ON attachments
WHEN NEW.stage_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM stages WHERE id = NEW.stage_id AND job_id = NEW.job_id)
BEGIN
    SELECT RAISE(ABORT, 'attachment stage must belong to its job');
END;
CREATE TRIGGER IF NOT EXISTS validate_attachment_stage_owner_update
BEFORE UPDATE OF job_id, stage_id ON attachments
WHEN NEW.stage_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM stages WHERE id = NEW.stage_id AND job_id = NEW.job_id)
BEGIN
    SELECT RAISE(ABORT, 'attachment stage must belong to its job');
END;
`

const meetingTypeConstraintsSQL = `
UPDATE stages
SET meeting_type = 'video'
WHERE meeting_type IS NULL OR meeting_type NOT IN ('video', 'phone', 'onsite');
CREATE TRIGGER IF NOT EXISTS validate_stage_meeting_type_insert
BEFORE INSERT ON stages
WHEN NEW.meeting_type IS NULL OR NEW.meeting_type NOT IN ('video', 'phone', 'onsite')
BEGIN
    SELECT RAISE(ABORT, 'invalid stage meeting type');
END;
CREATE TRIGGER IF NOT EXISTS validate_stage_meeting_type_update
BEFORE UPDATE OF meeting_type ON stages
WHEN NEW.meeting_type IS NULL OR NEW.meeting_type NOT IN ('video', 'phone', 'onsite')
BEGIN
    SELECT RAISE(ABORT, 'invalid stage meeting type');
END;
`

var legacyColumns = []columnMigration{
	{"stages", "meeting_date", "ALTER TABLE stages ADD COLUMN meeting_date TEXT NULL"},
	{"stages", "meeting_time", "ALTER TABLE stages ADD COLUMN meeting_time TEXT NULL"},
	{"stages", "meeting_url", "ALTER TABLE stages ADD COLUMN meeting_url TEXT NULL"},
	{"stages", "meeting_type", "ALTER TABLE stages ADD COLUMN meeting_type TEXT NULL DEFAULT 'video'"},
	{"jobs", "order_index", "ALTER TABLE jobs ADD COLUMN order_index INTEGER NOT NULL DEFAULT 0"},
	{"jobs", "company_overview", "ALTER TABLE jobs ADD COLUMN company_overview TEXT NOT NULL DEFAULT ''"},
	{"jobs", "company_domain", "ALTER TABLE jobs ADD COLUMN company_domain TEXT NULL"},
	{"jobs", "interview_notes", "ALTER TABLE jobs ADD COLUMN interview_notes TEXT NOT NULL DEFAULT ''"},
	{"jobs", "reasons_to_change", "ALTER TABLE jobs ADD COLUMN reasons_to_change TEXT NOT NULL DEFAULT ''"},
	{"jobs", "experience_notes", "ALTER TABLE jobs ADD COLUMN experience_notes TEXT NOT NULL DEFAULT ''"},
	{"jobs", "expected_salary", "ALTER TABLE jobs ADD COLUMN expected_salary TEXT NOT NULL DEFAULT ''"},
	{"jobs", "work_arrangement", "ALTER TABLE jobs ADD COLUMN work_arrangement TEXT NOT NULL DEFAULT 'unknown'"},
	{"jobs", "is_referral", "ALTER TABLE jobs ADD COLUMN is_referral INTEGER NOT NULL DEFAULT 0"},
	{"stages", "recruiter_name", "ALTER TABLE stages ADD COLUMN recruiter_name TEXT NULL"},
	{"stages", "recruiter_type", "ALTER TABLE stages ADD COLUMN recruiter_type TEXT NOT NULL DEFAULT 'none'"},
	{"stages", "recruiter_agency", "ALTER TABLE stages ADD COLUMN recruiter_agency TEXT NULL"},
	{"stages", "recruiter_contact", "ALTER TABLE stages ADD COLUMN recruiter_contact TEXT NULL"},
	{"stages", "interviewers_json", "ALTER TABLE stages ADD COLUMN interviewers_json TEXT NOT NULL DEFAULT '[]'"},
}

func ensureLegacyColumns(db schemaExecutor) error {
	for _, migration := range legacyColumns {
		exists, err := hasColumn(db, migration.table, migration.column)
		if err != nil {
			return fmt.Errorf("inspect %s.%s: %w", migration.table, migration.column, err)
		}
		if exists {
			continue
		}
		if _, err := db.Exec(migration.statement); err != nil {
			return fmt.Errorf("add %s.%s: %w", migration.table, migration.column, err)
		}
	}
	return nil
}

func hasColumn(db schemaExecutor, table, column string) (bool, error) {
	rows, err := db.Query("SELECT name FROM pragma_table_info(?) WHERE name = ?", table, column)
	if err != nil {
		return false, err
	}
	defer func() { _ = rows.Close() }()
	if rows.Next() {
		return true, nil
	}
	return false, rows.Err()
}

func restoreFromBackupIfEmpty(db *sql.DB, backupPath, initialBackupPath, attachmentsDir, cvDirectory string) {
	var count int
	if err := db.QueryRow("SELECT COUNT(*) FROM jobs").Scan(&count); err != nil || count > 0 {
		return
	}
	if err := db.QueryRow("SELECT COUNT(*) FROM technologies").Scan(&count); err != nil || count > 0 {
		return
	}

	backupSource := findBackupSource(backupPath, initialBackupPath)
	if backupSource == "" {
		return
	}

	snapshot, err := loadRecoverySnapshot(backupSource)
	if err != nil {
		slog.Warn("could not load recovery snapshot backup.json", "error", err.Error())
		return
	}
	if len(snapshot.Jobs) == 0 && len(snapshot.Technologies) == 0 {
		return
	}
	if err := restoreRecoverySnapshot(db, snapshot, attachmentsDir, cvDirectory); err != nil {
		slog.Error("could not restore recovery snapshot backup.json", "error", err.Error())
		return
	}
	slog.Info("restored recovery snapshot into empty database", "jobs", len(snapshot.Jobs), "technologies", len(snapshot.Technologies))
}

const maxBackupBytes = 64 << 20

func loadBackup(backupPath string) ([]models.Job, error) {
	snapshot, err := loadRecoverySnapshot(backupPath)
	if err != nil {
		return nil, err
	}
	return snapshot.Jobs, nil
}

func loadRecoverySnapshot(backupPath string) (models.RecoverySnapshot, error) {
	// backupPath comes from application configuration, not request input.
	file, err := os.Open(backupPath) // #nosec G304
	if err != nil {
		return models.RecoverySnapshot{}, err
	}
	defer func() { _ = file.Close() }()
	data, err := io.ReadAll(io.LimitReader(file, maxBackupBytes+1))
	if err != nil {
		return models.RecoverySnapshot{}, err
	}
	if len(data) > maxBackupBytes {
		return models.RecoverySnapshot{}, fmt.Errorf("backup exceeds %d-byte limit", maxBackupBytes)
	}
	var snapshot models.RecoverySnapshot
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) > 0 && trimmed[0] == '[' {
		if err := json.Unmarshal(data, &snapshot.Jobs); err != nil {
			return models.RecoverySnapshot{}, fmt.Errorf("parse backup: %w", err)
		}
		snapshot.NextCVVersion = 1
	} else if err := json.Unmarshal(data, &snapshot); err != nil {
		return models.RecoverySnapshot{}, fmt.Errorf("parse backup: %w", err)
	}
	if snapshot.Jobs == nil {
		return models.RecoverySnapshot{}, errors.New("backup snapshot has no job list")
	}
	return snapshot, nil
}

func restoreJobs(db *sql.DB, jobs []models.Job, attachmentsDir string) error {
	return restoreJobsWithCV(db, jobs, attachmentsDir, nil, "")
}

func restoreJobsWithCV(db *sql.DB, jobs []models.Job, attachmentsDir string, versions []models.CVVersion, cvDirectory string) error {
	snapshots := make([]models.CVVersionSnapshot, 0, len(versions))
	for _, version := range versions {
		snapshots = append(snapshots, version.Snapshot())
	}
	return restoreRecoverySnapshot(db, models.RecoverySnapshot{Jobs: jobs, CVVersions: snapshots}, attachmentsDir, cvDirectory)
}

func restoreRecoverySnapshot(db *sql.DB, snapshot models.RecoverySnapshot, attachmentsDir, cvDirectory string) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	statements, err := prepareRestoreStatements(tx)
	if err != nil {
		return err
	}
	defer statements.close()
	if err := restoreCVSnapshot(statements, snapshot.CVVersions, cvDirectory); err != nil {
		return err
	}
	if err := restoreTechnologyCatalog(tx, snapshot.Technologies); err != nil {
		return err
	}
	for _, period := range snapshot.SearchPeriods {
		if _, err := tx.Exec(`INSERT INTO search_periods (id, name, start_date, end_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
			period.ID, period.Name, period.StartDate, period.EndDate, period.CreatedAt, period.UpdatedAt); err != nil {
			return fmt.Errorf("restore search period %q: %w", period.ID, err)
		}
	}
	for _, job := range snapshot.Jobs {
		if err := restoreJob(statements, job, attachmentsDir); err != nil {
			return err
		}
	}
	if err := restoreRecoveryActivity(tx, snapshot.Jobs); err != nil {
		return err
	}
	return tx.Commit()
}

func restoreRecoveryActivity(tx *sql.Tx, jobs []models.Job) error {
	// Child-row insert triggers count as activity; restore the snapshot timestamp last.
	for _, job := range jobs {
		if _, err := tx.Exec(`UPDATE jobs SET last_activity_at = ? WHERE id = ?`, jobActivityTimestamp(job), job.ID); err != nil {
			return fmt.Errorf("restore job activity %q: %w", job.ID, err)
		}
	}
	return nil
}

func restoreTechnologyCatalog(tx *sql.Tx, technologies []models.Technology) error {
	for _, item := range technologies {
		if _, err := tx.Exec(`INSERT INTO technologies (id, name, normalized_name) VALUES (?, ?, ?)`, item.ID, item.Name, normalizeTechnologyName(item.Name)); err != nil {
			return fmt.Errorf("restore technology %q: %w", item.Name, err)
		}
		for _, alias := range item.Aliases {
			if _, err := tx.Exec(`INSERT INTO technology_aliases (technology_id, alias, normalized_alias) VALUES (?, ?, ?)`, item.ID, alias, normalizeTechnologyName(alias)); err != nil {
				return fmt.Errorf("restore technology alias %q: %w", alias, err)
			}
		}
	}
	return nil
}

func normalizeTechnologyName(value string) string {
	return strings.ToLower(strings.Join(strings.Fields(strings.TrimSpace(value)), " "))
}

// restoreCVSnapshot restores CV version rows with no owning user, which only
// happens when repopulating an empty database from the recovery snapshot before
// any account exists. cv_version_sequence is keyed per user, so nothing is seeded
// here: ClaimUnownedData advances the first user's sequence past these versions,
// which is why nextVersion is accepted but not applied.
func restoreCVSnapshot(statements *restoreStatements, versions []models.CVVersionSnapshot, cvDirectory string) error {
	for _, version := range versions {
		if err := verifyRecoveryCVBlob(version, cvDirectory); err != nil {
			return err
		}
		if _, err := statements.cvVersion.Exec(version.ID, version.Version, version.OriginalName, version.StoredFilename, version.FileSize, version.MimeType, version.SHA256, version.UploadedAt); err != nil {
			return fmt.Errorf("restore CV version %d: %w", version.Version, err)
		}
	}
	return nil
}

func verifyRecoveryCVBlob(version models.CVVersionSnapshot, cvDirectory string) error {
	filename := filepath.Base(version.StoredFilename)
	if filename != version.StoredFilename || filename == "." {
		return fmt.Errorf("unsafe CV filename in recovery snapshot")
	}
	// #nosec G304 -- filename is reduced to a basename and checked above.
	blob, err := os.Open(filepath.Join(cvDirectory, filename))
	if err != nil {
		return fmt.Errorf("open recovered CV version %d: %w", version.Version, err)
	}
	hash := sha256.New()
	written, copyErr := io.Copy(hash, io.LimitReader(blob, (50<<20)+1))
	closeErr := blob.Close()
	if copyErr != nil {
		return copyErr
	}
	if closeErr != nil {
		return closeErr
	}
	if written != version.FileSize || written > 50<<20 || hex.EncodeToString(hash.Sum(nil)) != version.SHA256 {
		return fmt.Errorf("CV version %d failed recovery checksum", version.Version)
	}
	return nil
}

type restoreStatements struct {
	job           *sql.Stmt
	jobTechnology *sql.Stmt
	cvVersion     *sql.Stmt
	stage         *sql.Stmt
	question      *sql.Stmt
	attachment    *sql.Stmt
}

const (
	restoreJobSQL = `
		INSERT INTO jobs (
			id, company_name, position_title, status, salary_type, salary_min, salary_max,
			salary_currency, recruiter_type, recruiter_name, recruiter_agency, recruiter_contact,
			interviewers_json, job_post_url, application_url, avatar_seed, keyword_note, description, company_overview,
		company_domain, interview_notes, reasons_to_change, experience_notes, expected_salary,
		is_referral, order_index, status_changed_at, application_sent_date, recruiter_first_contact_date,
			created_at, updated_at, last_activity_at, cv_version_id, search_period_id
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`
	restoreJobTechnologySQL = `INSERT INTO job_technologies (job_id, technology_id) VALUES (?, ?)`
	restoreCVVersionSQL     = `INSERT INTO cv_versions (id, version, original_name, stored_filename, file_size, mime_type, sha256, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
	restoreStageSQL         = `
		INSERT INTO stages (
			id, job_id, order_index, stage_type, custom_title, description, status,
			scheduled_at, meeting_date, meeting_time, meeting_url, meeting_type, notes,
			recruiter_name, recruiter_type, recruiter_agency, recruiter_contact, interviewers_json, created_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`
	restoreQuestionSQL = `
		INSERT INTO stage_questions (
			id, stage_id, order_index, question, answer_notes, is_asked, created_at
		) VALUES (?, ?, ?, ?, ?, ?, ?)
	`
	restoreAttachmentSQL = `
		INSERT INTO attachments (
			id, job_id, stage_id, original_name, stored_filename, absolute_path,
			file_size, mime_type, created_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
	`
)

// prepareRestoreStatements prepares every restore insert on tx and closes the ones already prepared when one fails.
func prepareRestoreStatements(tx *sql.Tx) (*restoreStatements, error) {
	statements := &restoreStatements{}
	targets := []struct {
		statement **sql.Stmt
		query     string
	}{
		{&statements.job, restoreJobSQL},
		{&statements.jobTechnology, restoreJobTechnologySQL},
		{&statements.cvVersion, restoreCVVersionSQL},
		{&statements.stage, restoreStageSQL},
		{&statements.question, restoreQuestionSQL},
		{&statements.attachment, restoreAttachmentSQL},
	}
	for _, target := range targets {
		statement, err := tx.Prepare(target.query)
		if err != nil {
			statements.close()
			return nil, err
		}
		*target.statement = statement
	}
	return statements, nil
}

// close releases the statements that were prepared.
func (statements *restoreStatements) close() {
	for _, statement := range []*sql.Stmt{
		statements.job, statements.jobTechnology, statements.cvVersion,
		statements.stage, statements.question, statements.attachment,
	} {
		if statement != nil {
			_ = statement.Close()
		}
	}
}

func restoreJob(statements *restoreStatements, job models.Job, attachmentsDir string) error {
	if err := restoreJobRow(statements.job, job); err != nil {
		return fmt.Errorf("restore job %q: %w", job.ID, err)
	}
	for _, technology := range job.Technologies {
		if _, err := statements.jobTechnology.Exec(job.ID, technology.ID); err != nil {
			return fmt.Errorf("restore technology assignment %q: %w", technology.ID, err)
		}
	}
	for _, stage := range job.Stages {
		if err := restoreStage(statements, job.ID, stage); err != nil {
			return fmt.Errorf("restore stage %q: %w", stage.ID, err)
		}
	}
	for _, attachment := range job.Attachments {
		if err := restoreAttachment(statements.attachment, job, attachment, attachmentsDir); err != nil {
			return fmt.Errorf("restore attachment %q: %w", attachment.ID, err)
		}
	}
	return nil
}

func restoreAttachment(statement *sql.Stmt, job models.Job, attachment models.Attachment, directory string) error {
	filename, err := safeStoredFilename(attachment.StoredFilename)
	if err != nil {
		return err
	}
	if err := validateAttachmentOwner(job, attachment); err != nil {
		return err
	}
	fileInfo, err := os.Lstat(filepath.Join(directory, filename))
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	if !fileInfo.Mode().IsRegular() || attachment.FileSize < 0 {
		return fmt.Errorf("attachment %q is not a regular file or has invalid size", attachment.ID)
	}
	return insertRestoredAttachment(statement, job.ID, attachment, filename)
}

func safeStoredFilename(storedFilename string) (string, error) {
	filename := filepath.Base(storedFilename)
	if filename != storedFilename || filename == "." || filename == string(filepath.Separator) {
		return "", fmt.Errorf("unsafe stored filename %q", storedFilename)
	}
	return filename, nil
}

func validateAttachmentOwner(job models.Job, attachment models.Attachment) error {
	if attachment.JobID != "" && attachment.JobID != job.ID {
		return fmt.Errorf("attachment belongs to job %q instead of %q", attachment.JobID, job.ID)
	}
	if attachment.StageID != nil && !jobContainsStage(job.Stages, *attachment.StageID) {
		return fmt.Errorf("attachment references unknown stage %q", *attachment.StageID)
	}
	return nil
}

func insertRestoredAttachment(statement *sql.Stmt, jobID string, attachment models.Attachment, filename string) error {
	mimeType := defaultString(attachment.MimeType, "application/octet-stream")
	_, err := statement.Exec(attachment.ID, jobID, attachment.StageID, attachment.OriginalName,
		filename, filename, attachment.FileSize, mimeType, attachment.CreatedAt)
	return err
}

func jobContainsStage(stages []models.Stage, stageID string) bool {
	for _, stage := range stages {
		if stage.ID == stageID {
			return true
		}
	}
	return false
}

func restoreJobRow(statement *sql.Stmt, job models.Job) error {
	recruiterType := defaultString(string(job.RecruiterType), string(models.RecruiterNone))
	salaryType := defaultString(string(job.SalaryType), string(models.SalaryUnknown))
	currency := defaultString(job.SalaryCurrency, "EUR")
	interviewers := []byte("[]")
	statusChangedAt := job.StatusChangedAt
	if statusChangedAt == 0 {
		statusChangedAt = job.CreatedAt
	}
	lastActivityAt := jobActivityTimestamp(job)
	if job.Interviewers != nil {
		encoded, _ := json.Marshal(job.Interviewers)
		interviewers = encoded
	}
	_, err := statement.Exec(job.ID, job.CompanyName, job.PositionTitle, job.Status, salaryType,
		job.SalaryMin, job.SalaryMax, currency, recruiterType, job.RecruiterName,
		job.RecruiterAgency, job.RecruiterContact, string(interviewers), job.JobPostURL, job.ApplicationURL,
		job.AvatarSeed, job.KeywordNote, job.Description, job.CompanyOverview, job.CompanyDomain,
		job.InterviewNotes, job.ReasonsToChange, job.ExperienceNotes, job.ExpectedSalary,
		job.IsReferral, job.OrderIndex, statusChangedAt, job.ApplicationSentDate, job.RecruiterFirstContactDate,
		job.CreatedAt, job.UpdatedAt, lastActivityAt, selectedCVVersionID(job), job.SearchPeriodID)
	return err
}

func jobActivityTimestamp(job models.Job) int64 {
	if job.LastActivityAt != 0 {
		return job.LastActivityAt
	}
	lastActivityAt := max(job.UpdatedAt, job.CreatedAt, job.StatusChangedAt)
	if lastActivityAt != 0 {
		return lastActivityAt
	}
	return time.Now().Unix()
}

func selectedCVVersionID(job models.Job) any {
	if job.SelectedCVVersion == nil {
		return nil
	}
	return job.SelectedCVVersion.ID
}

func restoreStage(statements *restoreStatements, jobID string, stage models.Stage) error {
	if err := restoreStageRow(statements.stage, jobID, stage); err != nil {
		return err
	}
	for _, question := range stage.Questions {
		if _, err := statements.question.Exec(question.ID, stage.ID, question.OrderIndex,
			question.Question, question.AnswerNotes, question.IsAsked, question.CreatedAt); err != nil {
			return fmt.Errorf("restore question %q: %w", question.ID, err)
		}
	}
	return nil
}

func restoreStageRow(statement *sql.Stmt, jobID string, stage models.Stage) error {
	recruiterType := defaultString(string(stage.RecruiterType), "none")
	meetingType := defaultString(stage.MeetingType, "video")
	interviewers := []byte("[]")
	if stage.Interviewers != nil {
		encoded, _ := json.Marshal(stage.Interviewers)
		interviewers = encoded
	}
	_, err := statement.Exec(stage.ID, jobID, stage.OrderIndex, stage.StageType, stage.CustomTitle,
		stage.Description, stage.Status, stage.ScheduledAt, stage.MeetingDate, stage.MeetingTime,
		stage.MeetingURL, meetingType, stage.Notes, stage.RecruiterName, recruiterType,
		stage.RecruiterAgency, stage.RecruiterContact, string(interviewers), stage.CreatedAt)
	return err
}

func defaultString(value, fallback string) string {
	if value == "" {
		return fallback
	}
	return value
}

// findBackupSource prefers the mutable data backup, then falls back to an immutable seed.
func findBackupSource(backupPath, initialBackupPath string) string {
	if _, err := os.Stat(backupPath); err == nil {
		return backupPath
	} else if !os.IsNotExist(err) {
		return ""
	}
	if initialBackupPath == "" {
		return ""
	}
	if _, err := os.Stat(initialBackupPath); err != nil {
		return ""
	}
	return initialBackupPath
}
