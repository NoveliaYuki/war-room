package service

import (
	"database/sql"
	"net/http/httptest"
	"strings"
	"testing"
)

func countRows(t *testing.T, db *sql.DB, table string) int {
	t.Helper()
	var count int
	// #nosec G202 -- table is a fixed literal chosen by the test.
	if err := db.QueryRow(`SELECT COUNT(*) FROM ` + table).Scan(&count); err != nil {
		t.Fatal(err)
	}
	return count
}

func firstSignInIdentity() GoogleIdentity {
	return GoogleIdentity{Sub: "sub-first", Email: "allowed@example.com", EmailVerified: true, Name: "First"}
}

func TestUpsertUserFromGoogleRollsBackWhenTheDatabaseFails(t *testing.T) {
	tests := []struct {
		name string
		// existing signs the user in once before the sabotage, so the next sign-in takes the update path.
		existing bool
		// usersTable is where the users end up after the sabotage.
		usersTable string
		sabotage   string
		want       string
	}{
		{name: "user count unavailable", usersTable: "users_gone", sabotage: `ALTER TABLE users RENAME TO users_gone`, want: "count existing users"},
		{name: "user lookup fails", sabotage: `ALTER TABLE users RENAME COLUMN google_sub TO google_sub_gone`, want: "look up user"},
		{name: "user insert rejected", sabotage: `CREATE TRIGGER block_user_insert BEFORE INSERT ON users BEGIN SELECT RAISE(ABORT, 'insert blocked'); END`, want: "create user"},
		{name: "user update rejected", existing: true, sabotage: `CREATE TRIGGER block_user_update BEFORE UPDATE ON users BEGIN SELECT RAISE(ABORT, 'update blocked'); END`, want: "update user"},
		{name: "updated user vanishes", existing: true, sabotage: `CREATE TRIGGER drop_updated_user AFTER UPDATE ON users BEGIN DELETE FROM users WHERE id = NEW.id; END`, want: "read updated user"},
		{name: "adopting pre-account data fails", sabotage: `ALTER TABLE jobs RENAME TO jobs_gone`, want: "adopt pre-account data"},
		{name: "commit rejected by a deferred constraint", sabotage: `CREATE TABLE deferred_parent (id TEXT PRIMARY KEY);
			CREATE TABLE deferred_child (parent_id TEXT REFERENCES deferred_parent(id) DEFERRABLE INITIALLY DEFERRED);
			CREATE TRIGGER orphan_on_user_insert AFTER INSERT ON users BEGIN INSERT INTO deferred_child (parent_id) VALUES ('missing'); END`, want: "FOREIGN KEY"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			auth, db := newAuthTestService(t)
			usersBefore := 0
			if test.existing {
				if _, err := auth.UpsertUserFromGoogle(firstSignInIdentity(), "203.0.113.5"); err != nil {
					t.Fatal(err)
				}
				usersBefore = 1
			}
			if _, err := db.Exec(test.sabotage); err != nil {
				t.Fatal(err)
			}
			user, err := auth.UpsertUserFromGoogle(firstSignInIdentity(), "203.0.113.5")
			if err == nil || user != nil || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("user=%+v error=%v, want %q", user, err, test.want)
			}
			table := test.usersTable
			if table == "" {
				table = "users"
			}
			if got := countRows(t, db, table); got != usersBefore {
				t.Fatalf("users after the failed sign-in=%d, want %d", got, usersBefore)
			}
		})
	}
}

func TestCreateTestSessionSurfacesUpsertFailure(t *testing.T) {
	auth, db := newAuthTestService(t)
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	recorder := httptest.NewRecorder()
	if err := auth.CreateTestSession(recorder, "allowed@example.com"); err == nil {
		t.Fatal("CreateTestSession succeeded against a closed database")
	}
	if len(recorder.Result().Cookies()) != 0 {
		t.Fatalf("a failed sign-in must not set a session cookie: %v", recorder.Result().Cookies())
	}
}

func TestAuthenticateTreatsSessionLookupFailureAsSignedOut(t *testing.T) {
	auth, db := newAuthTestService(t)
	recorder := httptest.NewRecorder()
	if err := auth.CreateTestSession(recorder, "allowed@example.com"); err != nil {
		t.Fatal(err)
	}
	cookie := issuedSessionCookie(t, recorder)
	if _, ok := auth.Authenticate(httptest.NewRecorder(), authenticatedRequest(cookie)); !ok {
		t.Fatal("the issued session should authenticate before the failure")
	}
	if _, err := db.Exec(`DROP TABLE sessions`); err != nil {
		t.Fatal(err)
	}
	if userID, ok := auth.Authenticate(httptest.NewRecorder(), authenticatedRequest(cookie)); ok || userID != "" {
		t.Fatalf("userID=%q ok=%v, want signed out", userID, ok)
	}
}
