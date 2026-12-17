package service

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"war-room/backend/pkg/config"
	"war-room/backend/pkg/models"
)

// failingCVReader fails every read with err.
type failingCVReader struct{ err error }

func (reader failingCVReader) Read([]byte) (int, error) { return 0, reader.err }

// zeroCVReader yields an endless stream of zero bytes.
type zeroCVReader struct{}

func (zeroCVReader) Read(buffer []byte) (int, error) {
	clear(buffer)
	return len(buffer), nil
}

func cvDigest(content string) string {
	digest := sha256.Sum256([]byte(content))
	return hex.EncodeToString(digest[:])
}

func requireNoCVState(t *testing.T, fixture attachmentOwnerFixture) {
	t.Helper()
	entries, err := os.ReadDir(fixture.cfg.CVDir)
	if err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("CV directory should be empty, found %d entries (first %q)", len(entries), entries[0].Name())
	}
	versions, err := fixture.service.ListCVVersions(testUserID)
	if err != nil || len(versions) != 0 {
		t.Fatalf("versions=%+v err=%v", versions, err)
	}
}

func TestStoreCVVersionReportsStagingFailures(t *testing.T) {
	tests := []struct {
		name    string
		prepare func(t *testing.T, fixture attachmentOwnerFixture)
		body    io.Reader
		want    string
	}{
		{name: "missing upload directory", body: strings.NewReader("cv"), want: "create temporary CV file",
			prepare: func(t *testing.T, fixture attachmentOwnerFixture) {
				if err := os.RemoveAll(fixture.cfg.CVDir); err != nil {
					t.Fatal(err)
				}
			}},
		{name: "unreadable body", body: failingCVReader{err: errors.New("connection reset")}, want: "write CV upload: connection reset"},
		{name: "stream beyond the size limit", body: io.LimitReader(zeroCVReader{}, 50<<20+1), want: "exceeds the 50 MiB limit"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			fixture := newAttachmentOwnerFixture(t)
			if test.prepare != nil {
				test.prepare(t, fixture)
			}
			_, err := fixture.service.StoreCVVersion(testUserID, "resume.pdf", test.body, 0, "application/pdf")
			if err == nil || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("error=%v, want %q", err, test.want)
			}
			requireNoCVState(t, fixture)
		})
	}
}

func TestStoreCVVersionDefaultsMissingMimeType(t *testing.T) {
	fixture := newAttachmentOwnerFixture(t)
	version, err := fixture.service.StoreCVVersion(testUserID, "resume.pdf", strings.NewReader("cv bytes"), 8, "")
	if err != nil {
		t.Fatal(err)
	}
	stored, err := fixture.service.GetCVVersion(testUserID, version.ID)
	if err != nil || stored.MimeType != "application/octet-stream" {
		t.Fatalf("stored=%+v err=%v", stored, err)
	}
}

func TestInstallCVBlobReportsFilesystemErrors(t *testing.T) {
	t.Run("temporary file vanished before the rename", func(t *testing.T) {
		directory := t.TempDir()
		digest := cvDigest("cv")
		created, err := installCVBlob(filepath.Join(directory, "absent"), directory, digest)
		if created || err == nil || !strings.Contains(err.Error(), "install CV file") {
			t.Fatalf("created=%v err=%v", created, err)
		}
		if _, statErr := os.Lstat(filepath.Join(directory, digest)); !os.IsNotExist(statErr) {
			t.Fatalf("blob should not exist: %v", statErr)
		}
	})
	t.Run("stored blob cannot be opened", func(t *testing.T) {
		directory := t.TempDir()
		digest := cvDigest("cv")
		loop := filepath.Join(directory, digest)
		if err := os.Symlink(loop, loop); err != nil {
			t.Skipf("symlinks unavailable: %v", err)
		}
		created, err := installCVBlob(filepath.Join(directory, "absent"), directory, digest)
		if created || err == nil || !strings.Contains(err.Error(), "check stored CV") {
			t.Fatalf("created=%v err=%v", created, err)
		}
	})
}

func TestSameFileHashRejectsUnreadableFile(t *testing.T) {
	directory, err := os.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = directory.Close() }()
	if sameFileHash(directory, cvDigest("")) {
		t.Fatal("a directory handle must not count as matching content")
	}
}

func TestCVServiceReportsDatabaseFailures(t *testing.T) {
	t.Run("assign with an unreachable database", func(t *testing.T) {
		fixture := newAttachmentOwnerFixture(t)
		if err := fixture.db.Close(); err != nil {
			t.Fatal(err)
		}
		versionID := "any-version"
		if err := fixture.service.AssignCVVersion(testUserID, "owner-a", &versionID); err == nil || errors.Is(err, sql.ErrNoRows) {
			t.Fatalf("assign error=%v", err)
		}
	})
	t.Run("delete rejected by the database", func(t *testing.T) {
		fixture := newAttachmentOwnerFixture(t)
		version := storeCVTestVersion(t, fixture.service, "resume.pdf", "keep me")
		if _, err := fixture.db.Exec(`CREATE TRIGGER block_cv_delete BEFORE DELETE ON cv_versions BEGIN SELECT RAISE(ABORT, 'delete blocked'); END`); err != nil {
			t.Fatal(err)
		}
		err := fixture.service.DeleteCVVersion(testUserID, version.ID)
		if err == nil || errors.Is(err, ErrCVVersionInUse) || !strings.Contains(err.Error(), "delete blocked") {
			t.Fatalf("delete error=%v", err)
		}
		if _, statErr := os.Stat(filepath.Join(fixture.cfg.CVDir, version.StoredFilename)); statErr != nil {
			t.Fatalf("blob of the surviving version was removed: %v", statErr)
		}
		if _, getErr := fixture.service.GetCVVersion(testUserID, version.ID); getErr != nil {
			t.Fatalf("version should survive: %v", getErr)
		}
	})
}

func TestMigrateLegacyCVReportsUnreachableDatabase(t *testing.T) {
	fixture := newAttachmentOwnerFixture(t)
	if err := fixture.db.Close(); err != nil {
		t.Fatal(err)
	}
	if err := fixture.service.MigrateLegacyCVAttachments(); err == nil {
		t.Fatal("migration must report the database failure")
	}
}

func legacyCVPair() ([]models.Attachment, [][]byte, []int64) {
	attachments := []models.Attachment{
		{ID: "legacy-a", JobID: "owner-a", OriginalName: "resume.pdf", StoredFilename: "legacy-a.pdf", MimeType: "application/pdf"},
		{ID: "legacy-b", JobID: "owner-b", OriginalName: "resume copy.pdf", StoredFilename: "legacy-b.pdf", MimeType: "application/pdf"},
	}
	return attachments, [][]byte{[]byte("legacy CV"), []byte("legacy CV")}, []int64{100, 200}
}

func requireLegacyAttachmentsKept(t *testing.T, fixture attachmentOwnerFixture) {
	t.Helper()
	remaining, err := fixture.repo.GetAllAttachments()
	if err != nil || len(remaining) != 2 {
		t.Fatalf("remaining=%+v err=%v", remaining, err)
	}
	for _, name := range []string{"legacy-a.pdf", "legacy-b.pdf"} {
		if _, err := os.Stat(filepath.Join(fixture.cfg.AttachmentsDir, name)); err != nil {
			t.Fatalf("legacy copy %q was removed: %v", name, err)
		}
	}
}

func TestMigrateLegacyCVKeepsFilesWhenVersionCannotBeSaved(t *testing.T) {
	fixture := newAttachmentOwnerFixture(t)
	attachments, contents, createdAt := legacyCVPair()
	insertLegacyMigrationFixtures(t, fixture, attachments, contents, createdAt)
	if _, err := fixture.db.Exec(`CREATE TRIGGER block_cv_insert BEFORE INSERT ON cv_versions BEGIN SELECT RAISE(ABORT, 'insert blocked'); END`); err != nil {
		t.Fatal(err)
	}
	if err := fixture.service.MigrateLegacyCVAttachments(); err == nil || !strings.Contains(err.Error(), "insert blocked") {
		t.Fatalf("migration error=%v", err)
	}
	requireLegacyAttachmentsKept(t, fixture)
	if versions, err := fixture.service.ListCVVersions(testUserID); err != nil || len(versions) != 0 {
		t.Fatalf("versions=%+v err=%v", versions, err)
	}
}

func TestMigrateLegacyCVLeavesFilesWhenAVersionAlreadyExists(t *testing.T) {
	fixture := newAttachmentOwnerFixture(t)
	existing := storeCVTestVersion(t, fixture.service, "uploaded.pdf", "uploaded CV")
	attachments, contents, createdAt := legacyCVPair()
	insertLegacyMigrationFixtures(t, fixture, attachments, contents, createdAt)
	if err := fixture.service.MigrateLegacyCVAttachments(); err != nil {
		t.Fatal(err)
	}
	requireLegacyAttachmentsKept(t, fixture)
	versions, err := fixture.service.ListCVVersions(testUserID)
	if err != nil || len(versions) != 1 || versions[0].ID != existing.ID {
		t.Fatalf("versions=%+v err=%v", versions, err)
	}
}

func TestHashLegacyCVRejectsUnreadableAttachment(t *testing.T) {
	directory := t.TempDir()
	if err := os.Mkdir(filepath.Join(directory, "folder"), 0700); err != nil {
		t.Fatal(err)
	}
	digest, err := hashLegacyCV(directory, models.Attachment{StoredFilename: "folder"})
	if err == nil || digest != "" {
		t.Fatalf("digest=%q err=%v", digest, err)
	}
}

func TestInstallLegacyCVBlobHandlesExistingAndUnreachableDestinations(t *testing.T) {
	content := "legacy CV"
	chosen := models.Attachment{StoredFilename: "legacy.pdf", FileSize: int64(len(content))}
	t.Run("matching blob already installed", func(t *testing.T) {
		directory := t.TempDir()
		cfg := &config.Config{AttachmentsDir: directory, CVDir: directory}
		if err := os.WriteFile(filepath.Join(directory, cvDigest(content)), []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
		if err := installLegacyCVBlob(cfg, chosen, cvDigest(content)); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("storage directory is a file", func(t *testing.T) {
		directory := t.TempDir()
		notDirectory := filepath.Join(directory, "cvs")
		if err := os.WriteFile(notDirectory, []byte("file"), 0600); err != nil {
			t.Fatal(err)
		}
		err := installLegacyCVBlob(&config.Config{AttachmentsDir: directory, CVDir: notDirectory}, chosen, cvDigest(content))
		if err == nil || errors.Is(err, os.ErrNotExist) {
			t.Fatalf("error=%v", err)
		}
	})
}

func TestCopyVerifiedFileReportsFailuresWithoutLeavingTemporaryFiles(t *testing.T) {
	content := "legacy CV"
	tests := []struct {
		name     string
		source   func(t *testing.T, directory string) string
		target   func(t *testing.T, directory string) string
		wantText string
	}{
		{name: "missing source", source: func(t *testing.T, directory string) string { return filepath.Join(directory, "absent") },
			target: func(t *testing.T, directory string) string { return filepath.Join(directory, "out") }},
		{name: "missing destination directory", source: writeCVSource(content),
			target: func(t *testing.T, directory string) string { return filepath.Join(directory, "nodir", "out") }},
		{name: "unreadable source", source: func(t *testing.T, directory string) string { return directory },
			target: func(t *testing.T, directory string) string { return filepath.Join(directory, "out") }},
		{name: "content changed", source: writeCVSource("other bytes"),
			target:   func(t *testing.T, directory string) string { return filepath.Join(directory, "out") },
			wantText: "changed during migration"},
		{name: "destination is a directory", source: writeCVSource(content), target: makeCVDirectoryTarget,
			wantText: "not a regular file"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			directory := t.TempDir()
			source, target := test.source(t, directory), test.target(t, directory)
			err := copyVerifiedFile(source, target, cvDigest(content), int64(len(content)))
			if err == nil || !strings.Contains(err.Error(), test.wantText) {
				t.Fatalf("error=%v, want text %q", err, test.wantText)
			}
			leftovers, globErr := filepath.Glob(filepath.Join(directory, ".cv-migration-*"))
			if globErr != nil || len(leftovers) != 0 {
				t.Fatalf("temporary files left behind: %v (%v)", leftovers, globErr)
			}
			if info, statErr := os.Lstat(target); statErr == nil && !info.IsDir() {
				t.Fatalf("a failed copy must not publish the destination: %v", info.Name())
			}
		})
	}
}

func writeCVSource(content string) func(t *testing.T, directory string) string {
	return func(t *testing.T, directory string) string {
		path := filepath.Join(directory, "source.pdf")
		if err := os.WriteFile(path, []byte(content), 0600); err != nil {
			panic(err)
		}
		return path
	}
}

func makeCVDirectoryTarget(t *testing.T, directory string) string {
	t.Helper()
	target := filepath.Join(directory, "occupied")
	if err := os.Mkdir(target, 0700); err != nil {
		t.Fatal(err)
	}
	return target
}
