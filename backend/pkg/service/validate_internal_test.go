package service

import (
	"errors"
	"strings"
	"testing"

	"war-room/backend/pkg/models"
)

func ptr[T any](value T) *T { return &value }

func TestCheckTextLengthAndCharacters(t *testing.T) {
	for _, test := range []struct {
		name  string
		value string
		max   int
		want  string
	}{
		{"empty", "", 5, ""},
		{"at the limit", "abcde", 5, ""},
		{"runes count once", "ééééé", 5, ""},
		{"over the limit", "abcdef", 5, detailTooLong},
		{"multibyte over the limit", "éééééé", 5, detailTooLong},
		{"tab newline and carriage return", "a\tb\r\nc", 10, ""},
		{"NUL", "a\x00b", 10, detailBadChars},
		{"escape", "a\x1bb", 10, detailBadChars},
		{"delete", "a\x7fb", 10, detailBadChars},
		{"invalid UTF-8", "a\xffb", 10, detailBadChars},
		{"long beats characters", "a\x00bcdefgh", 5, detailTooLong},
	} {
		t.Run(test.name, func(t *testing.T) {
			assertDetail(t, checkText("field", test.value, test.max), test.want)
		})
	}
}

// assertDetail requires err to be an invalid-field error whose detail is want, or nil when want is empty.
func assertDetail(t *testing.T, err error, want string) {
	t.Helper()
	if want == "" {
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		return
	}
	if !errors.Is(err, ErrInvalidField) || !IsValidationError(err) {
		t.Fatalf("error %v is not a validation error", err)
	}
	if !strings.Contains(err.Error(), want) {
		t.Fatalf("error %q does not carry detail %q", err, want)
	}
}

func TestCheckTextsSkipsAbsentValues(t *testing.T) {
	if err := checkTexts(textRule{"a", nil, 1}, textRule{"b", ptr("x"), 1}); err != nil {
		t.Fatal(err)
	}
	assertDetail(t, checkTexts(textRule{"a", nil, 1}, textRule{"b", ptr("xy"), 1}), detailTooLong)
}

func TestCheckWebURL(t *testing.T) {
	for _, test := range []struct {
		name  string
		value string
		want  string
	}{
		{"empty clears", "", ""},
		{"blank clears", "   ", ""},
		{"https", "https://example.com/jobs/1?ref=a#b", ""},
		{"http uppercase scheme", "HTTP://example.com", ""},
		{"host and port", "https://example.com:8443/x", ""},
		{"no scheme", "example.com/jobs/1", ""},
		{"host with port and no scheme", "localhost:3000/jobs", ""},
		{"javascript", "javascript:alert(1)", detailBadURL},
		{"javascript with a digit and a slash", "javascript:1/alert(1)", detailBadURL},
		{"javascript with a digit and a query", "javascript:1?alert(1):0", detailBadURL},
		{"data with a digit and a slash", "data:1/html,<script>1</script>", detailBadURL},
		{"vbscript with a digit", "vbscript:1/msgbox(1)", detailBadURL},
		{"host with a port and a query", "example.com:8080?x=1", ""},
		{"javascript mixed case", "JaVaScRiPt:alert(1)", detailBadURL},
		{"data", "data:text/html;base64,PHNjcmlwdD4=", detailBadURL},
		{"file", "file:///etc/passwd", detailBadURL},
		{"ftp", "ftp://example.com/x", detailBadURL},
		{"vbscript", "vbscript:msgbox(1)", detailBadURL},
		{"no host", "https:///path", detailBadURL},
		{"scheme with no host", "http:", detailBadURL},
		{"root relative", "/api/jobs", detailBadURL},
		{"protocol relative", "//evil.example", detailBadURL},
		{"backslash", `\\evil.example`, detailBadURL},
		{"tab splits the scheme", "java\tscript:alert(1)", detailBadURL},
		{"newline", "https://example.com/\nx", detailBadURL},
		{"NUL", "https://example.com/\x00", detailBadChars},
		{"too long", "https://example.com/" + strings.Repeat("a", MaxURLRunes), detailTooLong},
		{"malformed", "http://[::1", detailBadURL},
	} {
		t.Run(test.name, func(t *testing.T) {
			assertDetail(t, checkWebURL("job_post_url", &test.value), test.want)
		})
	}
	if err := checkWebURL("job_post_url", nil); err != nil {
		t.Fatalf("absent URL: %v", err)
	}
	if err := checkWebURL("job_post_url", ptr("x"+strings.Repeat("a", MaxURLRunes-1))); err != nil {
		t.Fatalf("URL at the limit: %v", err)
	}
}

func TestCheckDomain(t *testing.T) {
	for _, test := range []struct {
		name  string
		value string
		want  string
	}{
		{"empty clears", "", ""},
		{"hostname", "example.com", ""},
		{"subdomain upper case", "Careers.Example.COM", ""},
		{"https prefix", "https://example.com/", ""},
		{"javascript", "javascript:alert(1)", detailBadDomain},
		{"data", "data:text/html,x", detailBadDomain},
		{"file", "file:///etc/passwd", detailBadDomain},
		{"path", "example.com/path", detailBadDomain},
		{"traversal", "../../etc/passwd", detailBadDomain},
		{"ip address", "127.0.0.1", detailBadDomain},
		{"userinfo", "user@example.com", detailBadDomain},
		{"space", "example .com", detailBadDomain},
		{"underscore", "exa_mple.com", detailBadDomain},
		{"NUL", "example.com\x00", detailBadChars},
		{"too long", strings.Repeat("a", 300) + ".com", detailTooLong},
		{"label too long", strings.Repeat("a", 64) + ".com", detailBadDomain},
	} {
		t.Run(test.name, func(t *testing.T) {
			assertDetail(t, checkDomain("company_domain", &test.value), test.want)
		})
	}
	if err := checkDomain("company_domain", nil); err != nil {
		t.Fatalf("absent domain: %v", err)
	}
}

func TestValidateID(t *testing.T) {
	for _, test := range []struct {
		id   string
		want string
	}{
		{"3f2a9c1e-6b1d-4c8e-9a2f-0d5e7b1c4a90", ""},
		{"job-1", ""},
		{"missing", ""},
		{"a.b_c-d", ""},
		{strings.Repeat("a", MaxIDRunes), ""},
		{"-leading", ""},
		{"legacy:id~1", ""},
		{"", detailBadID},
		{strings.Repeat("a", MaxIDRunes+1), detailBadID},
		{"../etc/passwd", detailBadID},
		{"..", detailBadID},
		{".", detailBadID},
		{"a b", detailBadID},
		{"a\tb", detailBadID},
		{"a\x00b", detailBadID},
		{"a\x7fb", detailBadID},
		{`a\b`, detailBadID},
		{"'; DROP TABLE jobs;--", detailBadID},
		{"idé", detailBadID},
	} {
		assertDetail(t, ValidateID("id", test.id), test.want)
	}
}

func TestCheckOptionalIDAndIDList(t *testing.T) {
	if err := checkOptionalID("search_period_id", nil); err != nil {
		t.Fatal(err)
	}
	if err := checkOptionalID("search_period_id", ptr("  ")); err != nil {
		t.Fatalf("blank clears the link: %v", err)
	}
	assertDetail(t, checkOptionalID("search_period_id", ptr("a b")), detailBadID)
	if err := checkIDList("ids", []string{"a", "b"}, 2); err != nil {
		t.Fatal(err)
	}
	assertDetail(t, checkIDList("ids", []string{"a", "b", "c"}, 2), detailTooMany)
	assertDetail(t, checkIDList("ids", []string{"a", "b c"}, 2), detailBadID)
}

func TestCheckInterviewers(t *testing.T) {
	if err := checkInterviewers("interviewers", []models.Interviewer{{Name: "Ana", Role: "CTO", Notes: "n"}}); err != nil {
		t.Fatal(err)
	}
	assertDetail(t, checkInterviewers("interviewers", make([]models.Interviewer, MaxInterviewers+1)), detailTooMany)
	assertDetail(t, checkInterviewers("interviewers", []models.Interviewer{{Name: strings.Repeat("a", MaxShortTextRunes+1)}}), detailTooLong)
	assertDetail(t, checkInterviewers("interviewers", []models.Interviewer{{Name: "ok", Role: "a\x00"}}), detailBadChars)
	assertDetail(t, checkInterviewers("interviewers", []models.Interviewer{{Name: "ok", Notes: strings.Repeat("a", MaxLongTextRunes+1)}}), detailTooLong)
}

func TestCheckSalaryBound(t *testing.T) {
	for _, test := range []struct {
		value *int64
		want  string
	}{
		{nil, ""}, {ptr(int64(0)), ""}, {ptr(int64(MaxSalary)), ""},
		{ptr(int64(-1)), detailBadNumber}, {ptr(int64(MaxSalary + 1)), detailBadNumber},
	} {
		assertDetail(t, checkSalaryBound("salary_min", test.value), test.want)
	}
}

func TestValidateJobFilters(t *testing.T) {
	for _, test := range []struct {
		status, search string
		want           string
	}{
		{"", "", ""}, {"all", "", ""}, {"waiting", "go dev", ""}, {"rejected", strings.Repeat("a", MaxQueryRunes), ""},
		{"archived", "", "invalid status"}, {"waiting' OR 1=1", "", "invalid status"},
		{"", strings.Repeat("a", MaxQueryRunes+1), detailTooLong}, {"", "a\x00", detailBadChars},
	} {
		assertDetail(t, ValidateJobFilters(test.status, test.search), test.want)
	}
	assertDetail(t, ValidateQueryText("q", strings.Repeat("é", MaxQueryRunes+1)), detailTooLong)
}

func TestValidateDriveFolder(t *testing.T) {
	assertDetail(t, ValidateDriveFolder("", ""), "")
	assertDetail(t, ValidateDriveFolder("1AbC_d-9", "Backups"), "")
	assertDetail(t, ValidateDriveFolder("a/b", "Backups"), detailBadID)
	assertDetail(t, ValidateDriveFolder(strings.Repeat("a", 129), ""), detailBadID)
	assertDetail(t, ValidateDriveFolder("1AbC", strings.Repeat("a", MaxShortTextRunes+1)), detailTooLong)
}

func TestUploadNames(t *testing.T) {
	long := strings.Repeat("a", MaxFilenameBytes-4) + ".pdf"
	for _, test := range []struct {
		name       string
		file       string
		attachment error
		cv         error
	}{
		{"pdf", "resume.pdf", nil, nil},
		{"upper case pdf", "RESUME.PDF", nil, nil},
		{"unicode", "currículum.pdf", nil, nil},
		{"text note", "notes.txt", nil, ErrCVFileType},
		{"no extension", "resume", nil, ErrCVFileType},
		{"exe", "setup.exe", ErrAttachmentFileType, ErrCVFileType},
		{"shell script upper case", "run.SH", ErrAttachmentFileType, ErrCVFileType},
		{"at the length limit", long, nil, nil},
		{"over the length limit", "a" + long, ErrInvalidFilename, ErrInvalidFilename},
		{"NUL", "resume\x00.pdf", ErrInvalidFilename, ErrInvalidFilename},
		{"newline", "resume\n.pdf", ErrInvalidFilename, ErrInvalidFilename},
		{"escape", "re\x1bsume.pdf", ErrInvalidFilename, ErrInvalidFilename},
		{"invalid UTF-8", "re\xffsume.pdf", ErrInvalidFilename, ErrInvalidFilename},
	} {
		t.Run(test.name, func(t *testing.T) {
			if err := ValidateAttachmentName(test.file); !errors.Is(err, test.attachment) || (err == nil) != (test.attachment == nil) {
				t.Fatalf("attachment name error = %v, want %v", err, test.attachment)
			}
			if err := ValidateCVName(test.file); !errors.Is(err, test.cv) || (err == nil) != (test.cv == nil) {
				t.Fatalf("CV name error = %v, want %v", err, test.cv)
			}
			if err := ValidateAttachmentName(test.file); err != nil && !IsValidationError(err) {
				t.Fatalf("%v is not reported as a validation error", err)
			}
		})
	}
}

func TestTrimmedRunesCutsAtACharacterBoundary(t *testing.T) {
	for _, test := range []struct {
		value string
		limit int
		want  string
	}{
		{"short", 10, "short"}, {"abcdef", 3, "abc"}, {"ééééé", 3, "ééé"}, {"ab cd", 3, "ab"}, {"éé", 2, "éé"},
	} {
		if got := trimmedRunes(test.value, test.limit); got != test.want {
			t.Errorf("trimmedRunes(%q, %d) = %q, want %q", test.value, test.limit, got, test.want)
		}
	}
}

func TestValidateReorder(t *testing.T) {
	if err := validateReorder("", "", []string{"a"}); err != nil {
		t.Fatal(err)
	}
	assertDetail(t, validateReorder("job_id", "bad id", []string{"a"}), detailBadID)
	assertDetail(t, validateReorder("job_id", "job", []string{"a", "bad id"}), detailBadID)
	assertDetail(t, validateReorder("job_id", "job", make([]string, MaxReorderIDs+1)), detailTooMany)
}

func TestJobInputsShareOneSetOfLimits(t *testing.T) {
	long := strings.Repeat("a", MaxShortTextRunes+1)
	assertDetail(t, validateCreateJobInput(models.CreateJobInput{CompanyName: long}), detailTooLong)
	assertDetail(t, validateUpdateJobInput(models.UpdateJobInput{CompanyName: &long}), detailTooLong)
	assertDetail(t, validateUpdateJobInput(models.UpdateJobInput{JobPostURL: ptr("javascript:alert(1)")}), detailBadURL)
	assertDetail(t, validateUpdateJobInput(models.UpdateJobInput{CompanyDomain: ptr("../x")}), detailBadDomain)
	assertDetail(t, validateCreateJobInput(models.CreateJobInput{TechnologyIDs: []string{"a b"}}), detailBadID)
	assertDetail(t, validateCreateJobInput(models.CreateJobInput{SalaryMin: ptr(int64(-5))}), detailBadNumber)
	if err := validateCreateJobInput(models.CreateJobInput{CompanyName: "Acme", PositionTitle: "Engineer",
		JobPostURL: ptr("https://acme.example/jobs/1"), CompanyDomain: ptr("acme.example"), TechnologyIDs: []string{}}); err != nil {
		t.Fatal(err)
	}
}

func TestStageAndQuestionInputsShareOneSetOfLimits(t *testing.T) {
	long := strings.Repeat("a", MaxShortTextRunes+1)
	assertDetail(t, validateCreateStageText(models.CreateStageInput{JobID: "job-1", CustomTitle: &long}), detailTooLong)
	assertDetail(t, validateCreateStageText(models.CreateStageInput{JobID: "job 1"}), detailBadID)
	assertDetail(t, validateUpdateStageText(models.UpdateStageInput{MeetingURL: ptr("file:///x")}), detailBadURL)
	assertDetail(t, validateUpdateStageText(models.UpdateStageInput{MeetingTime: &long}), detailTooLong)
	assertDetail(t, validateScheduleText(models.ScheduleMeetingInput{MeetingTime: "10:00", MeetingURL: ptr("data:,x")}), detailBadURL)
	assertDetail(t, validateScheduleText(models.ScheduleMeetingInput{MeetingTime: long}), detailTooLong)
	assertDetail(t, validateQuestionTexts(ptr("why\x00"), nil), detailBadChars)
	assertDetail(t, validateQuestionTexts(nil, ptr(strings.Repeat("a", MaxLongTextRunes+1))), detailTooLong)
	if err := validateScheduleText(models.ScheduleMeetingInput{MeetingTime: "10:00", MeetingURL: ptr("https://meet.example/x")}); err != nil {
		t.Fatal(err)
	}
}

func TestSanitizeText(t *testing.T) {
	for _, test := range []struct {
		name  string
		value string
		max   int
		want  string
	}{
		{"clean text", "Senior Engineer", 50, "Senior Engineer"},
		{"keeps tabs and line breaks", "a\tb\r\nc", 50, "a\tb\r\nc"},
		{"drops control characters", "a\x00b\x07c\x7fd", 50, "abcd"},
		{"drops invalid UTF-8", "a\xffb", 50, "ab"},
		{"cuts at a character boundary", "ééééé", 3, "ééé"},
	} {
		if got := SanitizeText(test.value, test.max); got != test.want {
			t.Errorf("%s: SanitizeText = %q, want %q", test.name, got, test.want)
		}
	}
}

func TestValidWebURLAndCompanyDomain(t *testing.T) {
	for value, want := range map[string]bool{"": true, "https://example.com/x": true, "javascript:alert(1)": false} {
		if got := ValidWebURL(value); got != want {
			t.Errorf("ValidWebURL(%q) = %v", value, got)
		}
	}
	for value, want := range map[string]bool{"": true, "example.com": true, "127.0.0.1": false, "example.com/x": false} {
		if got := ValidCompanyDomain(value); got != want {
			t.Errorf("ValidCompanyDomain(%q) = %v", value, got)
		}
	}
}
