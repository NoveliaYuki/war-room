package service

import (
	"errors"
	"strings"
	"time"
)

// Validation errors for quiet-hours configuration.
var (
	ErrQuietHoursTime     = errors.New("quiet hours start and end must be HH:MM in 24-hour format")
	ErrQuietHoursEqual    = errors.New("quiet hours start and end must not be equal")
	ErrQuietHoursTimeZone = errors.New("quiet hours time zone must be an IANA time zone name")
)

// QuietHours describes a daily local time window [start, end) during which
// timed background sweeps and scheduled backups do not start. The zero value
// is disabled.
type QuietHours struct {
	enabled     bool
	startMinute int
	endMinute   int
	location    *time.Location
}

// ParseQuietHours validates and builds a QuietHours window. When enabled is
// false, the returned window is disabled and start, end, and timeZone are not
// enforced.
func ParseQuietHours(enabled bool, start, end, timeZone string) (QuietHours, error) {
	if !enabled {
		return QuietHours{}, nil
	}
	startMinute, ok := parseTimeOfDay(strings.TrimSpace(start))
	if !ok {
		return QuietHours{}, ErrQuietHoursTime
	}
	endMinute, ok := parseTimeOfDay(strings.TrimSpace(end))
	if !ok {
		return QuietHours{}, ErrQuietHoursTime
	}
	if startMinute == endMinute {
		return QuietHours{}, ErrQuietHoursEqual
	}
	location, err := loadScheduleLocation(strings.TrimSpace(timeZone))
	if err != nil {
		return QuietHours{}, ErrQuietHoursTimeZone
	}
	return QuietHours{
		enabled:     true,
		startMinute: startMinute,
		endMinute:   endMinute,
		location:    location,
	}, nil
}

// Enabled reports whether quiet hours are active.
func (q QuietHours) Enabled() bool {
	return q.enabled && q.location != nil
}

// Contains reports whether t falls inside the quiet-hours window [start, end)
// in the configured IANA time zone.
func (q QuietHours) Contains(t time.Time) bool {
	if !q.Enabled() {
		return false
	}
	local := t.In(q.location)
	minute := local.Hour()*60 + local.Minute()
	if q.startMinute < q.endMinute {
		return minute >= q.startMinute && minute < q.endMinute
	}
	return minute >= q.startMinute || minute < q.endMinute
}

// LocalDate returns t's calendar date (YYYY-MM-DD) in the quiet-hours zone,
// or in UTC when quiet hours are disabled.
func (q QuietHours) LocalDate(t time.Time) string {
	if !q.Enabled() {
		return t.UTC().Format(time.DateOnly)
	}
	return t.In(q.location).Format(time.DateOnly)
}

// String returns a human-readable summary for logs.
func (q QuietHours) String() string {
	if !q.Enabled() {
		return "disabled"
	}
	return formatTimeOfDay(q.startMinute) + "-" + formatTimeOfDay(q.endMinute) + " " + q.location.String()
}
