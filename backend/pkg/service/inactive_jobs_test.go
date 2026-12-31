package service

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"war-room/backend/pkg/models"
	"war-room/backend/pkg/repository"
)

func TestInactiveWaitingSchedulerChecksOnStartup(t *testing.T) {
	fixture := newAttachmentOwnerFixture(t)
	job := &models.Job{ID: "scheduler-startup", CompanyName: "Example", PositionTitle: "Engineer", Status: models.StatusWaiting,
		SalaryType: models.SalaryUnknown, SalaryCurrency: "EUR", RecruiterType: models.RecruiterNone}
	if err := fixture.repo.InsertJob(testUserID, job); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	if _, err := fixture.db.Exec(`UPDATE jobs SET last_activity_at = ? WHERE id = ?`, now.Add(-30*24*time.Hour).Unix(), job.ID); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	startInactiveWaitingSchedulerWithQuietHours(ctx, fixture.repo, func() time.Time { return now }, time.Hour, QuietHours{}, nil)
	stored, err := fixture.repo.GetJobByID(testUserID, job.ID)
	if err != nil || stored.Status != models.StatusRejected {
		t.Fatalf("startup sweep status=%q err=%v, want rejected", stored.Status, err)
	}
}

func TestInactiveWaitingSchedulerTriggersBackupAfterAutomaticRejection(t *testing.T) {
	fixture := newAttachmentOwnerFixture(t)
	job := &models.Job{ID: "scheduler-backup", CompanyName: "Example", PositionTitle: "Engineer", Status: models.StatusWaiting,
		SalaryType: models.SalaryUnknown, SalaryCurrency: "EUR", RecruiterType: models.RecruiterNone}
	if err := fixture.repo.InsertJob(testUserID, job); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 10, 13, 12, 0, 0, 0, time.UTC)
	if _, err := fixture.db.Exec(`UPDATE jobs SET last_activity_at = ? WHERE id = ?`, now.Add(-30*24*time.Hour).Unix(), job.ID); err != nil {
		t.Fatal(err)
	}
	calls := 0
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	StartInactiveWaitingSchedulerWithQuietHours(ctx, fixture.repo, time.Hour, QuietHours{}, func(string) { calls++ })
	if calls != 1 {
		t.Fatalf("automatic status change backup calls=%d, want 1", calls)
	}
}

func TestCheckAllUsersInactiveWaitingJobsSurfacesListUserIDsFailure(t *testing.T) {
	fixture := newAttachmentOwnerFixture(t)
	if _, err := fixture.db.Exec(`DROP TABLE users`); err != nil {
		t.Fatal(err)
	}
	// Must not panic despite the failure; it just logs and returns.
	checkAllUsersInactiveWaitingJobs(fixture.repo, time.Now(), nil)
}

func TestCheckAllUsersInactiveWaitingJobsSurfacesRejectFailurePerUser(t *testing.T) {
	fixture := newAttachmentOwnerFixture(t)
	if _, err := fixture.db.Exec(`DROP TABLE jobs`); err != nil {
		t.Fatal(err)
	}
	calls := 0
	// Must not panic and must not invoke onRejected for the failed user.
	checkAllUsersInactiveWaitingJobs(fixture.repo, time.Now(), func(string) { calls++ })
	if calls != 0 {
		t.Fatalf("onRejected called %d times despite the lookup failing", calls)
	}
}

func TestInactiveWaitingSchedulerPublicEntry(t *testing.T) {
	fixture := newAttachmentOwnerFixture(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	StartInactiveWaitingSchedulerWithQuietHours(ctx, fixture.repo, time.Hour, QuietHours{}, nil)
}

func seedStaleWaitingJob(t *testing.T, fixture attachmentOwnerFixture, id string, lastActivity time.Time) {
	t.Helper()
	job := &models.Job{ID: id, CompanyName: "Example", PositionTitle: "Engineer", Status: models.StatusWaiting,
		SalaryType: models.SalaryUnknown, SalaryCurrency: "EUR", RecruiterType: models.RecruiterNone}
	if err := fixture.repo.InsertJob(testUserID, job); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.db.Exec(`UPDATE jobs SET last_activity_at = ? WHERE id = ?`, lastActivity.Unix(), job.ID); err != nil {
		t.Fatal(err)
	}
}

func waitForJobStatus(t *testing.T, repo *repository.Repository, jobID string, want models.JobStatus) {
	t.Helper()
	deadline := time.After(time.Second)
	for {
		stored, err := repo.GetJobByID(testUserID, jobID)
		if err != nil {
			t.Fatal(err)
		}
		if stored.Status == want {
			return
		}
		select {
		case <-deadline:
			t.Fatalf("job %s status=%q, want %q", jobID, stored.Status, want)
		case <-time.After(5 * time.Millisecond):
		}
	}
}

func TestInactiveWaitingSchedulerSkipsQuietHoursAndRunsWhenAllowed(t *testing.T) {
	fixture := newAttachmentOwnerFixture(t)
	qh := mustQuietHours(t, "21:00", "09:00", "Europe/Madrid")
	// Start at 23:00 CET (22:00 UTC), simulating a night-time restart.
	clock := &fakeClock{now: time.Date(2026, 3, 28, 22, 0, 0, 0, time.UTC)}
	seedStaleWaitingJob(t, fixture, "night-job", clock.Now().Add(-30*24*time.Hour))

	var backupCalls atomic.Int32
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	startInactiveWaitingSchedulerWithQuietHours(ctx, fixture.repo, clock.Now, 10*time.Millisecond, qh, func(string) {
		backupCalls.Add(1)
	})

	// Startup during quiet hours must not reject the job or trigger a backup.
	stored, err := fixture.repo.GetJobByID(testUserID, "night-job")
	if err != nil || stored.Status != models.StatusWaiting || backupCalls.Load() != 0 {
		t.Fatalf("quiet startup: status=%q backups=%d err=%v", stored.Status, backupCalls.Load(), err)
	}

	// Still quiet at 08:59 CEST on spring-forward day (2026-03-29 06:59 UTC).
	clock.Set(time.Date(2026, 3, 29, 6, 59, 0, 0, time.UTC))
	time.Sleep(30 * time.Millisecond)
	stored, err = fixture.repo.GetJobByID(testUserID, "night-job")
	if err != nil || stored.Status != models.StatusWaiting || backupCalls.Load() != 0 {
		t.Fatalf("still quiet at 08:59 CEST: status=%q backups=%d err=%v", stored.Status, backupCalls.Load(), err)
	}

	// Allowed at 09:00 CEST (2026-03-29 07:00 UTC).
	clock.Set(time.Date(2026, 3, 29, 7, 0, 0, 0, time.UTC))
	waitForJobStatus(t, fixture.repo, "night-job", models.StatusRejected)
	if backupCalls.Load() != 1 {
		t.Fatalf("expected 1 backup call once allowed, got %d", backupCalls.Load())
	}
}

func TestInactiveWaitingSchedulerRunsOncePerLocalDayAcrossSpringForward(t *testing.T) {
	fixture := newAttachmentOwnerFixture(t)
	qh := mustQuietHours(t, "21:00", "09:00", "Europe/Madrid")
	// Saturday 2026-03-28 09:30 CET (08:30 UTC).
	clock := &fakeClock{now: time.Date(2026, 3, 28, 8, 30, 0, 0, time.UTC)}
	seedStaleWaitingJob(t, fixture, "day1-job", clock.Now().Add(-30*24*time.Hour))

	var backupCalls atomic.Int32
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	startInactiveWaitingSchedulerWithQuietHours(ctx, fixture.repo, clock.Now, 10*time.Millisecond, qh, func(string) {
		backupCalls.Add(1)
	})
	if backupCalls.Load() != 1 {
		t.Fatalf("expected initial daytime run, got %d backups", backupCalls.Load())
	}

	// Another stale job added later the same day must wait until the next day.
	clock.Set(time.Date(2026, 3, 28, 12, 0, 0, 0, time.UTC))
	seedStaleWaitingJob(t, fixture, "day2-job", clock.Now().Add(-30*24*time.Hour))
	time.Sleep(30 * time.Millisecond)
	stored, err := fixture.repo.GetJobByID(testUserID, "day2-job")
	if err != nil || stored.Status != models.StatusWaiting || backupCalls.Load() != 1 {
		t.Fatalf("same-day tick must skip: status=%q backups=%d err=%v", stored.Status, backupCalls.Load(), err)
	}

	// Sunday 2026-03-29 09:30 CEST (07:30 UTC) is only 23 hours later due to DST.
	clock.Set(time.Date(2026, 3, 29, 7, 30, 0, 0, time.UTC))
	waitForJobStatus(t, fixture.repo, "day2-job", models.StatusRejected)
	if backupCalls.Load() != 2 {
		t.Fatalf("expected next-day run across spring forward, got %d backups", backupCalls.Load())
	}
}

func TestInactiveWaitingSchedulerRepeatsAfterInterval(t *testing.T) {
	fixture := newAttachmentOwnerFixture(t)
	job := &models.Job{ID: "scheduler-tick", CompanyName: "Example", PositionTitle: "Engineer", Status: models.StatusWaiting,
		SalaryType: models.SalaryUnknown, SalaryCurrency: "EUR", RecruiterType: models.RecruiterNone}
	if err := fixture.repo.InsertJob(testUserID, job); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 10, 13, 12, 0, 0, 0, time.UTC)
	if _, err := fixture.db.Exec(`UPDATE jobs SET last_activity_at = ? WHERE id = ?`, now.Add(-30*24*time.Hour+time.Second).Unix(), job.ID); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	nowFn := func() time.Time {
		if calls.Add(1) == 1 {
			return now
		}
		return now.Add(2 * time.Second)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	startInactiveWaitingSchedulerWithQuietHours(ctx, fixture.repo, nowFn, 10*time.Millisecond, QuietHours{}, nil)
	deadline := time.After(time.Second)
	for {
		stored, err := fixture.repo.GetJobByID(testUserID, job.ID)
		if err != nil {
			t.Fatal(err)
		}
		if stored.Status == models.StatusRejected {
			if calls.Load() < 2 {
				t.Fatal("job was rejected before the scheduled repeat")
			}
			return
		}
		select {
		case <-deadline:
			t.Fatal("scheduled sweep did not reject job")
		case <-time.After(5 * time.Millisecond):
		}
	}
}
