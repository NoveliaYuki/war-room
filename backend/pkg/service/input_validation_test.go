package service

import (
	"os"
	"strings"
	"testing"

	"war-room/backend/pkg/models"
)

// requireJobCount fails unless userID holds exactly want jobs.
func requireJobCount(t *testing.T, fixture attachmentOwnerFixture, want int) {
	t.Helper()
	jobs, err := fixture.repo.GetAllJobs(testUserID, "", "")
	if err != nil || len(jobs) != want {
		t.Fatalf("jobs=%d err=%v, want %d", len(jobs), err, want)
	}
}

// TestRegressionJobTextLengthIsRefused fails when a job field takes more text than its limit.
func TestRegressionJobTextLengthIsRefused(t *testing.T) {
	fixture := newAttachmentOwnerFixture(t)
	before := 2
	requireJobCount(t, fixture, before)
	long := strings.Repeat("x", MaxShortTextRunes+1)
	if _, err := fixture.service.CreateJob(testUserID, models.CreateJobInput{CompanyName: "Acme", PositionTitle: long}); !IsValidationError(err) {
		t.Fatalf("over-long title error = %v", err)
	}
	huge := strings.Repeat("é", MaxLongTextRunes+1)
	if _, err := fixture.service.CreateJob(testUserID, models.CreateJobInput{CompanyName: "Acme", PositionTitle: "Engineer", Description: &huge}); !IsValidationError(err) {
		t.Fatalf("over-long description error = %v", err)
	}
	requireJobCount(t, fixture, before)
	if _, err := fixture.service.UpdateJob(testUserID, "owner-a", models.UpdateJobInput{InterviewNotes: &huge}); !IsValidationError(err) {
		t.Fatalf("over-long notes update error = %v", err)
	}
	job, err := fixture.service.GetFullJobDetails(testUserID, "owner-a")
	if err != nil || job.InterviewNotes != "" {
		t.Fatalf("job was changed by a refused update: %+v %v", job, err)
	}
}

// TestRegressionJobLinkSchemeIsRefused fails when a job link may use a scheme other than http or https.
func TestRegressionJobLinkSchemeIsRefused(t *testing.T) {
	fixture := newAttachmentOwnerFixture(t)
	hostile := "javascript:alert(document.cookie)"
	for name, input := range map[string]models.CreateJobInput{
		"job post":    {CompanyName: "Acme", PositionTitle: "Engineer", JobPostURL: &hostile},
		"application": {CompanyName: "Acme", PositionTitle: "Engineer", ApplicationURL: &hostile},
		"domain":      {CompanyName: "Acme", PositionTitle: "Engineer", CompanyDomain: &hostile},
	} {
		if _, err := fixture.service.CreateJob(testUserID, input); !IsValidationError(err) {
			t.Fatalf("%s link %q error = %v", name, hostile, err)
		}
	}
	requireJobCount(t, fixture, 2)
	data := "data:text/html,<script>1</script>"
	if _, err := fixture.service.UpdateJob(testUserID, "owner-a", models.UpdateJobInput{JobPostURL: &data}); !IsValidationError(err) {
		t.Fatalf("update with a data link error = %v", err)
	}
	if _, err := fixture.service.UpdateStage(testUserID, fixture.ownedStage.ID, models.UpdateStageInput{MeetingURL: &data}); !IsValidationError(err) {
		t.Fatalf("stage with a data link error = %v", err)
	}
}

// TestRegressionUploadTypeAndFilenameAreRefused fails when a CV or attachment name is not checked.
func TestRegressionUploadTypeAndFilenameAreRefused(t *testing.T) {
	fixture := newAttachmentOwnerFixture(t)
	content := func() *strings.Reader { return strings.NewReader("data") }
	for _, name := range []string{"cv.exe", "cv.html", "cv", "cv\x00.pdf", strings.Repeat("a", 300) + ".pdf"} {
		if _, err := fixture.service.StoreCVVersion(testUserID, name, content(), 4, "application/pdf"); !IsValidationError(err) {
			t.Fatalf("CV name %q error = %v", name, err)
		}
	}
	for _, name := range []string{"run.exe", "setup.MSI", "x.ps1", "a\nb.txt", strings.Repeat("a", 300) + ".txt"} {
		if _, err := fixture.service.StoreAttachment(testUserID, "owner-a", nil, name, content(), 4, "text/plain"); !IsValidationError(err) {
			t.Fatalf("attachment name %q error = %v", name, err)
		}
	}
	for _, directory := range []string{fixture.cfg.CVDir, fixture.cfg.AttachmentsDir} {
		entries, err := os.ReadDir(directory)
		if err != nil || len(entries) != 0 {
			t.Fatalf("%s holds %d files after refused uploads (err %v)", directory, len(entries), err)
		}
	}
	versions, err := fixture.service.ListCVVersions(testUserID)
	if err != nil || len(versions) != 0 {
		t.Fatalf("versions=%v err=%v", versions, err)
	}
}

// TestRegressionJobListQueryIsRefused fails when the list filters accept an unknown status or a long search.
func TestRegressionJobListQueryIsRefused(t *testing.T) {
	fixture := newAttachmentOwnerFixture(t)
	for _, query := range [][2]string{{"archived", ""}, {"", strings.Repeat("a", MaxQueryRunes+1)}, {"", "a\x00"}} {
		if _, err := fixture.service.GetAllJobs(testUserID, query[0], query[1]); !IsValidationError(err) {
			t.Fatalf("query %q error = %v", query, err)
		}
	}
	if jobs, err := fixture.service.GetAllJobs(testUserID, "all", ""); err != nil || len(jobs) != 2 {
		t.Fatalf("status all: %d jobs, err %v", len(jobs), err)
	}
}

// TestRegressionIdentifiersAndListsAreRefused fails when the service takes a malformed id or an oversized list.
func TestRegressionIdentifiersAndListsAreRefused(t *testing.T) {
	fixture := newAttachmentOwnerFixture(t)
	service := fixture.service
	if _, err := service.GetFullJobDetails(testUserID, "../../etc"); !IsValidationError(err) {
		t.Fatalf("get job error = %v", err)
	}
	if err := service.ReorderJobs(testUserID, make([]string, MaxReorderIDs+1)); !IsValidationError(err) {
		t.Fatalf("reorder error = %v", err)
	}
	if _, err := service.CreateStage(testUserID, models.CreateStageInput{JobID: "bad id", StageType: models.StageHR}); !IsValidationError(err) {
		t.Fatalf("stage job error = %v", err)
	}
	bad := "bad id"
	if err := service.AssignCVVersion(testUserID, "owner-a", &bad); !IsValidationError(err) {
		t.Fatalf("assign error = %v", err)
	}
	if _, err := service.CreateTechnology(testUserID, strings.Repeat("é", 81), nil); !IsValidationError(err) {
		t.Fatalf("technology name error = %v", err)
	}
	if _, err := service.CreateTechnology(testUserID, strings.Repeat("é", 80), nil); err != nil {
		t.Fatalf("an 80-character name written in two-byte letters is valid: %v", err)
	}
	if _, err := service.CreateSearchPeriod(testUserID, models.SearchPeriodInput{Name: "a\x00", StartDate: "2026-01-01"}); !IsValidationError(err) {
		t.Fatalf("period name error = %v", err)
	}
}
