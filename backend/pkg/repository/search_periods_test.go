package repository

import (
	"database/sql"
	"errors"
	"strings"
	"testing"
	"time"

	"war-room/backend/pkg/models"
)

func TestSearchPeriodRepositoryLifecycle(t *testing.T) {
	repo := newImportRepositoryFixture(t)
	period := &models.SearchPeriod{ID: "period-march", Name: "March", StartDate: "2026-03-01", EndDate: "2026-03-31"}
	requireSearchPeriodRepoSuccess(t, repo.CreateSearchPeriod(testUserID, period))
	requirePeriodTimestamps(t, period)
	requireSearchPeriodRepoError(t, repo.CreateSearchPeriod(testUserID, &models.SearchPeriod{ID: "period-overlap", Name: "Overlap", StartDate: "2026-03-31", EndDate: "2026-04-30"}), ErrSearchPeriodOverlap)
	if err := repo.UpdateSearchPeriod(testUserID, period.ID, models.SearchPeriodInput{Name: "March updated", StartDate: "2026-03-01", EndDate: "2026-03-31"}); err != nil {
		t.Fatal(err)
	}
	requireSearchPeriodRepoSuccess(t, repo.CreateSearchPeriod(testUserID, &models.SearchPeriod{ID: "period-april", Name: "April", StartDate: "2026-04-01", EndDate: "2026-04-30"}))
	loaded, err := repo.GetSearchPeriod(testUserID, period.ID)
	requireLoadedPeriod(t, loaded, err, "March updated")
	requireSearchPeriodRepoError(t, repo.UpdateSearchPeriod(testUserID, period.ID, models.SearchPeriodInput{Name: "Overlap", StartDate: "2026-03-01", EndDate: "2026-04-01"}), ErrSearchPeriodOverlap)
	requireSearchPeriodRepoError(t, repo.UpdateSearchPeriod(testUserID, "missing", models.SearchPeriodInput{Name: "Missing", StartDate: "2026-05-01", EndDate: "2026-05-31"}), sql.ErrNoRows)
	periods, err := repo.ListSearchPeriods(testUserID)
	requirePeriodList(t, periods, err, 2)
	missing, err := repo.GetSearchPeriod(testUserID, "missing")
	requireLoadedPeriod(t, missing, err, "")
	requireSearchPeriodRepoSuccess(t, repo.DeleteSearchPeriod(testUserID, period.ID))
	requireSearchPeriodRepoError(t, repo.DeleteSearchPeriod(testUserID, period.ID), sql.ErrNoRows)
}

func TestUpdatingSearchPeriodAssignsMatchingUnassignedJobs(t *testing.T) {
	repo := newImportRepositoryFixture(t)
	createPeriodTestJob(t, repo, "matching", "2026-03-15", nil)
	period := &models.SearchPeriod{ID: "march", Name: "March", StartDate: "2026-03-01", EndDate: "2026-03-10"}
	requireSearchPeriodRepoSuccess(t, repo.CreateSearchPeriod(testUserID, period))
	if err := repo.UpdateSearchPeriod(testUserID, period.ID, models.SearchPeriodInput{Name: period.Name, StartDate: "2026-03-01", EndDate: "2026-03-31"}); err != nil {
		t.Fatal(err)
	}
	var assignedID string
	if err := repo.db.QueryRow("SELECT search_period_id FROM jobs WHERE id = 'matching'").Scan(&assignedID); err != nil || assignedID != period.ID {
		t.Fatalf("assignment after extending period=%q err=%v", assignedID, err)
	}
}

func TestUpdatingSearchPeriodRollsBackWhenAssignmentFails(t *testing.T) {
	repo := newImportRepositoryFixture(t)
	createPeriodTestJob(t, repo, "matching", "2026-03-15", nil)
	period := &models.SearchPeriod{ID: "march", Name: "March", StartDate: "2026-03-01", EndDate: "2026-03-10"}
	requireSearchPeriodRepoSuccess(t, repo.CreateSearchPeriod(testUserID, period))
	if _, err := repo.db.Exec(`CREATE TRIGGER reject_period_assignment BEFORE UPDATE OF search_period_id ON jobs BEGIN SELECT RAISE(ABORT, 'no assignment'); END`); err != nil {
		t.Fatal(err)
	}
	err := repo.UpdateSearchPeriod(testUserID, period.ID, models.SearchPeriodInput{Name: period.Name, StartDate: "2026-03-01", EndDate: "2026-03-31"})
	if err == nil {
		t.Fatal("assignment trigger should roll back period update")
	}
	loaded, err := repo.GetSearchPeriod(testUserID, period.ID)
	if err != nil || loaded == nil || loaded.EndDate != "2026-03-10" {
		t.Fatalf("period after rollback=%+v err=%v", loaded, err)
	}
}

func TestOpenEndedPeriodAssignsMatchingUnassignedJobs(t *testing.T) {
	repo := newImportRepositoryFixture(t)
	createPeriodTestJob(t, repo, "inside", "2026-09-20", nil)
	createPeriodTestJob(t, repo, "outside", "2025-08-31", nil)
	assignedPeriod := &models.SearchPeriod{ID: "existing-period", Name: "Earlier", StartDate: "2026-01-01", EndDate: "2026-08-31"}
	requireSearchPeriodRepoSuccess(t, repo.CreateSearchPeriod(testUserID, assignedPeriod))
	createPeriodTestJob(t, repo, "already-assigned", "2026-09-21", &assignedPeriod.ID)
	ongoing := &models.SearchPeriod{ID: "ongoing-period", Name: "September 2026", StartDate: "2026-09-01"}
	requireSearchPeriodRepoSuccess(t, repo.CreateSearchPeriod(testUserID, ongoing))
	for _, test := range []struct {
		jobID string
		want  string
	}{
		{jobID: "inside", want: ongoing.ID},
		{jobID: "outside", want: ""},
		{jobID: "already-assigned", want: assignedPeriod.ID},
	} {
		var actual sql.NullString
		if err := repo.db.QueryRow("SELECT search_period_id FROM jobs WHERE id = ?", test.jobID).Scan(&actual); err != nil {
			t.Fatal(err)
		}
		if actual.String != test.want {
			t.Errorf("job %q assignment=%q, want %q", test.jobID, actual.String, test.want)
		}
	}
	period, err := repo.SearchPeriodForDate(testUserID, "2026-11-01")
	if err != nil || period == nil || period.ID != ongoing.ID {
		t.Fatalf("ongoing period for date=%+v err=%v", period, err)
	}
	if err := repo.CreateSearchPeriod(testUserID, &models.SearchPeriod{ID: "overlap", Name: "Overlap", StartDate: "2026-12-01", EndDate: "2027-01-01"}); !errors.Is(err, ErrSearchPeriodOverlap) {
		t.Fatalf("period after ongoing period error=%v, want overlap", err)
	}
}

func TestSearchPeriodCreationRollsBackWhenJobAssignmentFails(t *testing.T) {
	for _, endDate := range []string{"", "2026-09-30"} {
		t.Run(endDate, func(t *testing.T) {
			repo := newImportRepositoryFixture(t)
			createPeriodTestJob(t, repo, "inside", "2026-09-20", nil)
			if _, err := repo.db.Exec(`CREATE TRIGGER reject_period_assignment BEFORE UPDATE OF search_period_id ON jobs BEGIN SELECT RAISE(ABORT, 'no assignment'); END`); err != nil {
				t.Fatal(err)
			}
			period := &models.SearchPeriod{ID: "period", Name: "September", StartDate: "2026-09-01", EndDate: endDate}
			if err := repo.CreateSearchPeriod(testUserID, period); err == nil {
				t.Fatal("assignment trigger should roll back period creation")
			}
			if loaded, err := repo.GetSearchPeriod(testUserID, period.ID); err != nil || loaded != nil {
				t.Fatalf("period after rollback=%+v err=%v", loaded, err)
			}
		})
	}
}

func createPeriodTestJob(t *testing.T, repo *Repository, id, createdDate string, periodID *string) {
	t.Helper()
	job := &models.Job{ID: id, PositionTitle: "Engineer", Status: models.StatusWaiting, SalaryType: models.SalaryUnknown,
		SalaryCurrency: "EUR", RecruiterType: models.RecruiterNone, AvatarSeed: "seed", SearchPeriodID: periodID}
	if err := repo.InsertJob(testUserID, job); err != nil {
		t.Fatal(err)
	}
	created, err := time.ParseInLocation("2006-01-02", createdDate, time.Local)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := repo.db.Exec("UPDATE jobs SET created_at = ? WHERE id = ?", created.Unix(), id); err != nil {
		t.Fatal(err)
	}
}

func requirePeriodTimestamps(t *testing.T, period *models.SearchPeriod) {
	t.Helper()
	if period.CreatedAt == 0 || period.UpdatedAt == 0 {
		t.Fatalf("create timestamps missing: %+v", period)
	}
}

func requireLoadedPeriod(t *testing.T, period *models.SearchPeriod, err error, name string) {
	t.Helper()
	if err != nil || (name == "" && period != nil) || (name != "" && (period == nil || period.Name != name)) {
		t.Fatalf("loaded period=%+v err=%v, want name %q", period, err, name)
	}
}

func requirePeriodList(t *testing.T, periods []models.SearchPeriod, err error, count int) {
	t.Helper()
	if err != nil || len(periods) != count || periods[0].JobCount != 0 {
		t.Fatalf("period list=%+v err=%v", periods, err)
	}
}

func requireSearchPeriodRepoError(t *testing.T, err, expected error) {
	t.Helper()
	if !errors.Is(err, expected) {
		t.Fatalf("error=%v, want %v", err, expected)
	}
}

func requireSearchPeriodRepoSuccess(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func TestSearchPeriodCreationRejectsInvalidDates(t *testing.T) {
	repo := newImportRepositoryFixture(t)
	for _, test := range []struct{ name, start, end, want string }{
		{name: "invalid start", start: "2026-13-01", end: "2026-13-31", want: "parse search period start date"},
		{name: "invalid end", start: "2026-03-01", end: "2026-03-99", want: "parse search period end date"},
	} {
		t.Run(test.name, func(t *testing.T) {
			err := repo.CreateSearchPeriod(testUserID, &models.SearchPeriod{ID: "bad-dates", Name: "Bad", StartDate: test.start, EndDate: test.end})
			if err == nil || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("create error=%v, want %q", err, test.want)
			}
			if loaded, getErr := repo.GetSearchPeriod(testUserID, "bad-dates"); getErr != nil || loaded != nil {
				t.Fatalf("period after rollback=%+v err=%v", loaded, getErr)
			}
		})
	}
}

func requireErrorContaining(t *testing.T, err error, want string) {
	t.Helper()
	if err == nil || !strings.Contains(err.Error(), want) {
		t.Fatalf("error=%v, want text %q", err, want)
	}
}

func TestSearchPeriodCreationRollsBackWhenInsertIsRejected(t *testing.T) {
	repo := newImportRepositoryFixture(t)
	if _, err := repo.db.Exec(`CREATE TRIGGER reject_period_insert BEFORE INSERT ON search_periods BEGIN SELECT RAISE(ABORT, 'insert blocked'); END`); err != nil {
		t.Fatal(err)
	}
	err := repo.CreateSearchPeriod(testUserID, &models.SearchPeriod{ID: "april", Name: "April", StartDate: "2026-04-01", EndDate: "2026-04-30"})
	requireErrorContaining(t, err, "insert blocked")
	if april, getErr := repo.GetSearchPeriod(testUserID, "april"); getErr != nil || april != nil {
		t.Fatalf("rejected period was stored: %+v err=%v", april, getErr)
	}
}

func TestSearchPeriodUpdateKeepsThePeriodWhenTheUpdateIsRejected(t *testing.T) {
	repo := newImportRepositoryFixture(t)
	requireSearchPeriodRepoSuccess(t, repo.CreateSearchPeriod(testUserID, &models.SearchPeriod{ID: "march", Name: "March", StartDate: "2026-03-01", EndDate: "2026-03-31"}))
	if _, err := repo.db.Exec(`CREATE TRIGGER reject_period_update BEFORE UPDATE ON search_periods BEGIN SELECT RAISE(ABORT, 'update blocked'); END`); err != nil {
		t.Fatal(err)
	}
	err := repo.UpdateSearchPeriod(testUserID, "march", models.SearchPeriodInput{Name: "Renamed", StartDate: "2026-03-01", EndDate: "2026-03-31"})
	requireErrorContaining(t, err, "update blocked")
	loaded, getErr := repo.GetSearchPeriod(testUserID, "march")
	if getErr != nil || loaded == nil || loaded.Name != "March" {
		t.Fatalf("period after the rejected update=%+v err=%v", loaded, getErr)
	}
}

func TestSearchPeriodReadsReportDatabaseFailures(t *testing.T) {
	repo := newImportRepositoryFixture(t)
	if err := repo.db.Close(); err != nil {
		t.Fatal(err)
	}
	if periods, err := repo.ListSearchPeriods(testUserID); err == nil || periods != nil {
		t.Fatalf("ListSearchPeriods periods=%+v err=%v", periods, err)
	}
	if periods, err := repo.ListSearchPeriodsAllUsers(); err == nil || periods != nil {
		t.Fatalf("ListSearchPeriodsAllUsers periods=%+v err=%v", periods, err)
	}
	if err := repo.CreateSearchPeriod(testUserID, &models.SearchPeriod{ID: "closed", Name: "Closed", StartDate: "2026-01-01"}); err == nil {
		t.Fatal("CreateSearchPeriod should report a closed database")
	}
	if err := repo.UpdateSearchPeriod(testUserID, "closed", models.SearchPeriodInput{Name: "Closed", StartDate: "2026-01-01"}); err == nil {
		t.Fatal("UpdateSearchPeriod should report a closed database")
	}
}
