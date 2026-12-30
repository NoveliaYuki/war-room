package service

import (
	"errors"
	"strings"
	"testing"
	"time"
)

func mustQuietHours(t *testing.T, start, end, zone string) QuietHours {
	t.Helper()
	qh, err := ParseQuietHours(true, start, end, zone)
	if err != nil {
		t.Fatalf("ParseQuietHours(true, %q, %q, %q): %v", start, end, zone, err)
	}
	return qh
}

func TestParseQuietHoursDisabledByDefault(t *testing.T) {
	var zero QuietHours
	if zero.Enabled() {
		t.Fatal("zero QuietHours must be disabled")
	}
	if zero.Contains(time.Date(2026, 11, 13, 2, 0, 0, 0, time.UTC)) {
		t.Fatal("disabled QuietHours must not contain any time")
	}
	if zero.String() != "disabled" {
		t.Fatalf("zero.String() = %q, want disabled", zero.String())
	}
	disabled, err := ParseQuietHours(false, "bad", "bad", "Invalid/Zone")
	if err != nil {
		t.Fatalf("disabled quiet hours must ignore fields, got error %v", err)
	}
	if disabled.Enabled() {
		t.Fatal("ParseQuietHours(false, ...) must return disabled QuietHours")
	}
	utc := time.Date(2026, 11, 13, 23, 30, 0, 0, time.UTC)
	if got := disabled.LocalDate(utc); got != "2026-11-13" {
		t.Fatalf("disabled LocalDate = %q, want 2026-11-13", got)
	}
}

func TestParseQuietHoursRejectsInvalidConfig(t *testing.T) {
	cases := map[string]struct {
		start, end, zone string
		want             error
	}{
		"empty start":        {"", "09:00", "UTC", ErrQuietHoursTime},
		"empty end":          {"21:00", "", "UTC", ErrQuietHoursTime},
		"single digit hour":  {"9:00", "17:00", "UTC", ErrQuietHoursTime},
		"hour 24":            {"24:00", "06:00", "UTC", ErrQuietHoursTime},
		"minute 60":          {"21:00", "09:60", "UTC", ErrQuietHoursTime},
		"seconds included":   {"21:00:00", "09:00", "UTC", ErrQuietHoursTime},
		"non-time text":      {"night", "morning", "UTC", ErrQuietHoursTime},
		"equal start/end":    {"09:00", "09:00", "UTC", ErrQuietHoursEqual},
		"empty zone":         {"21:00", "09:00", "", ErrQuietHoursTimeZone},
		"local zone":         {"21:00", "09:00", "Local", ErrQuietHoursTimeZone},
		"unknown zone":       {"21:00", "09:00", "Mars/Olympus_Mons", ErrQuietHoursTimeZone},
		"overlong zone name": {"21:00", "09:00", strings.Repeat("A", 65), ErrQuietHoursTimeZone},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			if _, err := ParseQuietHours(true, tc.start, tc.end, tc.zone); !errors.Is(err, tc.want) {
				t.Fatalf("error = %v, want %v", err, tc.want)
			}
		})
	}
}

func TestParseQuietHoursTrimsAndFormats(t *testing.T) {
	qh := mustQuietHours(t, " 21:00 ", " 09:00 ", " Europe/Madrid ")
	if !qh.Enabled() {
		t.Fatal("expected enabled quiet hours")
	}
	if got := qh.String(); got != "21:00-09:00 Europe/Madrid" {
		t.Fatalf("String() = %q, want %q", got, "21:00-09:00 Europe/Madrid")
	}
	// 2026-11-13 23:30 UTC is 2026-11-14 00:30 CET in Madrid.
	if got := qh.LocalDate(time.Date(2026, 11, 13, 23, 30, 0, 0, time.UTC)); got != "2026-11-14" {
		t.Fatalf("LocalDate = %q, want 2026-11-14", got)
	}
}

func TestQuietHoursSameDayWindowBoundaries(t *testing.T) {
	madrid := mustLocation(t, "Europe/Madrid")
	qh := mustQuietHours(t, "01:00", "06:00", "Europe/Madrid")
	cases := []struct {
		hour, min, sec int
		want           bool
	}{
		{0, 59, 59, false},
		{1, 0, 0, true},
		{3, 30, 0, true},
		{5, 59, 59, true},
		{6, 0, 0, false},
		{23, 59, 59, false},
	}
	for _, tc := range cases {
		at := time.Date(2026, 11, 13, tc.hour, tc.min, tc.sec, 0, madrid)
		if got := qh.Contains(at); got != tc.want {
			t.Errorf("%s: Contains = %t, want %t", at.Format(time.RFC3339), got, tc.want)
		}
	}
}

func TestQuietHoursOvernightWindowBoundaries(t *testing.T) {
	madrid := mustLocation(t, "Europe/Madrid")
	qh := mustQuietHours(t, "21:00", "09:00", "Europe/Madrid")
	cases := []struct {
		hour, min, sec int
		want           bool
	}{
		{0, 0, 0, true},
		{8, 59, 59, true},
		{9, 0, 0, false},
		{14, 0, 0, false},
		{20, 59, 59, false},
		{21, 0, 0, true},
		{23, 59, 59, true},
	}
	for _, tc := range cases {
		at := time.Date(2026, 11, 13, tc.hour, tc.min, tc.sec, 0, madrid)
		if got := qh.Contains(at); got != tc.want {
			t.Errorf("%s: Contains = %t, want %t", at.Format(time.RFC3339), got, tc.want)
		}
	}
}

func TestQuietHoursEuropeMadridSpringForward(t *testing.T) {
	// Spring forward: 2026-03-29 01:00 UTC jumps from 02:00 CET to 03:00 CEST.
	overnight := mustQuietHours(t, "21:00", "09:00", "Europe/Madrid")
	overnightCases := []struct {
		at   time.Time
		want bool
		note string
	}{
		{time.Date(2026, 3, 28, 20, 0, 0, 0, time.UTC), true, "21:00 CET"},
		{time.Date(2026, 3, 29, 0, 59, 59, 0, time.UTC), true, "01:59:59 CET before jump"},
		{time.Date(2026, 3, 29, 1, 0, 0, 0, time.UTC), true, "03:00 CEST after jump"},
		{time.Date(2026, 3, 29, 6, 59, 59, 0, time.UTC), true, "08:59:59 CEST"},
		{time.Date(2026, 3, 29, 7, 0, 0, 0, time.UTC), false, "09:00 CEST ends quiet hours"},
		{time.Date(2026, 3, 29, 18, 59, 59, 0, time.UTC), false, "20:59:59 CEST"},
		{time.Date(2026, 3, 29, 19, 0, 0, 0, time.UTC), true, "21:00 CEST starts quiet hours"},
	}
	for _, tc := range overnightCases {
		if got := overnight.Contains(tc.at); got != tc.want {
			t.Errorf("overnight %s (%s): got %t, want %t", tc.at.Format(time.RFC3339), tc.note, got, tc.want)
		}
	}

	gap := mustQuietHours(t, "02:00", "04:00", "Europe/Madrid")
	gapCases := []struct {
		at   time.Time
		want bool
		note string
	}{
		{time.Date(2026, 3, 29, 0, 59, 59, 0, time.UTC), false, "01:59:59 CET"},
		{time.Date(2026, 3, 29, 1, 0, 0, 0, time.UTC), true, "03:00 CEST"},
		{time.Date(2026, 3, 29, 1, 59, 59, 0, time.UTC), true, "03:59:59 CEST"},
		{time.Date(2026, 3, 29, 2, 0, 0, 0, time.UTC), false, "04:00 CEST"},
	}
	for _, tc := range gapCases {
		if got := gap.Contains(tc.at); got != tc.want {
			t.Errorf("gap %s (%s): got %t, want %t", tc.at.Format(time.RFC3339), tc.note, got, tc.want)
		}
	}
}

func TestQuietHoursEuropeMadridFallBack(t *testing.T) {
	// Fall back: 2026-10-25 01:00 UTC falls back from 03:00 CEST to 02:00 CET.
	overnight := mustQuietHours(t, "21:00", "09:00", "Europe/Madrid")
	overnightCases := []struct {
		at   time.Time
		want bool
		note string
	}{
		{time.Date(2026, 10, 24, 19, 0, 0, 0, time.UTC), true, "21:00 CEST"},
		{time.Date(2026, 10, 25, 0, 30, 0, 0, time.UTC), true, "02:30 CEST first occurrence"},
		{time.Date(2026, 10, 25, 1, 30, 0, 0, time.UTC), true, "02:30 CET second occurrence"},
		{time.Date(2026, 10, 25, 7, 0, 0, 0, time.UTC), true, "08:00 CET still quiet"},
		{time.Date(2026, 10, 25, 7, 59, 59, 0, time.UTC), true, "08:59:59 CET"},
		{time.Date(2026, 10, 25, 8, 0, 0, 0, time.UTC), false, "09:00 CET ends quiet hours"},
		{time.Date(2026, 10, 25, 19, 59, 59, 0, time.UTC), false, "20:59:59 CET"},
		{time.Date(2026, 10, 25, 20, 0, 0, 0, time.UTC), true, "21:00 CET starts quiet hours"},
	}
	for _, tc := range overnightCases {
		if got := overnight.Contains(tc.at); got != tc.want {
			t.Errorf("overnight %s (%s): got %t, want %t", tc.at.Format(time.RFC3339), tc.note, got, tc.want)
		}
	}

	repeat := mustQuietHours(t, "02:00", "03:00", "Europe/Madrid")
	repeatCases := []struct {
		at   time.Time
		want bool
		note string
	}{
		{time.Date(2026, 10, 24, 23, 59, 59, 0, time.UTC), false, "01:59:59 CEST"},
		{time.Date(2026, 10, 25, 0, 0, 0, 0, time.UTC), true, "02:00 CEST"},
		{time.Date(2026, 10, 25, 0, 59, 59, 0, time.UTC), true, "02:59:59 CEST"},
		{time.Date(2026, 10, 25, 1, 0, 0, 0, time.UTC), true, "02:00 CET"},
		{time.Date(2026, 10, 25, 1, 59, 59, 0, time.UTC), true, "02:59:59 CET"},
		{time.Date(2026, 10, 25, 2, 0, 0, 0, time.UTC), false, "03:00 CET"},
	}
	for _, tc := range repeatCases {
		if got := repeat.Contains(tc.at); got != tc.want {
			t.Errorf("repeat %s (%s): got %t, want %t", tc.at.Format(time.RFC3339), tc.note, got, tc.want)
		}
	}
}
