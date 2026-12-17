package service

import (
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"unicode/utf8"

	"war-room/backend/pkg/models"
)

// Input limits. This block is the single source of truth: the HTTP handlers,
// the MCP tools and the README all point here. Every limit is far above what
// the interface itself allows or what real data holds, so it refuses abuse
// and mistakes without touching legitimate records.
const (
	// MaxShortTextRunes limits names, titles, agencies, contacts, and other one-line fields.
	MaxShortTextRunes = 200
	// MaxLongTextRunes limits descriptions, notes, overviews, and question text. It sits above the 60000-rune
	// overview a job import produces and the 32767-character cell a spreadsheet import can carry.
	MaxLongTextRunes = 100000
	// MaxKeywordInputRunes limits the keyword note before it is shortened to 100 characters.
	MaxKeywordInputRunes = 1000
	// MaxCurrencyRunes limits a salary currency code.
	MaxCurrencyRunes = 10
	// MaxURLRunes limits a job, application, or meeting link.
	MaxURLRunes = 2048
	// MaxDomainRunes limits a company domain, the longest valid DNS hostname.
	MaxDomainRunes = 253
	// MaxIDRunes limits a record identifier; generated identifiers are 36 characters.
	MaxIDRunes = 128
	// MaxQueryRunes limits free text in a query string, such as the job search.
	MaxQueryRunes = 200
	// MaxInterviewers limits the panel of one process or stage.
	MaxInterviewers = 50
	// MaxTechnologyIDs limits the Tech Stack of one process.
	MaxTechnologyIDs = 200
	// MaxReorderIDs limits the identifiers of one reorder request.
	MaxReorderIDs = 20000
	// MaxSalary is the largest salary bound accepted; salaries are whole currency units.
	MaxSalary = 1_000_000_000_000
	// MaxFilenameBytes limits the name of an uploaded file.
	MaxFilenameBytes = 255
)

// Static details of the validation errors. The interface translates each one in
// frontend/public/js/utils/serverMessages.js, and TestEveryServerMessageHasATranslation
// requires an entry for every constant in this block.
const (
	detailTooLong   = "text is too long"
	detailBadChars  = "text contains characters that are not allowed"
	detailBadURL    = "link must start with http:// or https://"
	detailBadDomain = "company domain must be a plain hostname"
	detailBadID     = "identifier is not valid"
	detailTooMany   = "too many items"
	detailBadNumber = "number is out of range"
)

// ErrInvalidFilename indicates an uploaded file whose name is too long or holds control characters.
var ErrInvalidFilename = errors.New("file name must be 255 bytes or fewer and contain no control characters")

// ErrCVFileType indicates a CV upload that is not a PDF file.
var ErrCVFileType = errors.New("CV must be a PDF file")

// ErrAttachmentFileType indicates an attachment whose type can run code when opened.
var ErrAttachmentFileType = errors.New("program and script files cannot be attached")

// fieldError is an ErrInvalidField that names the field and its limit.
type fieldError struct {
	detail string
	hint   string
}

func (e *fieldError) Error() string {
	return ErrInvalidField.Error() + ": " + e.detail + " (" + e.hint + ")"
}

func (e *fieldError) Unwrap() error { return ErrInvalidField }

func invalidField(field, detail string) error {
	return &fieldError{detail: detail, hint: field}
}

func limitedField(field, detail string, limit int, unit string) error {
	return &fieldError{detail: detail, hint: fmt.Sprintf("%s, at most %d %s", field, limit, unit)}
}

// hasForbiddenChars reports invalid UTF-8 and control characters. Tab, newline,
// and carriage return stay valid because pasted notes and CSV cells carry them.
func hasForbiddenChars(value string) bool {
	if !utf8.ValidString(value) {
		return true
	}
	for _, char := range value {
		if (char < 0x20 && char != '\t' && char != '\n' && char != '\r') || char == 0x7f {
			return true
		}
	}
	return false
}

// checkText refuses text over max runes or holding control characters.
func checkText(field, value string, max int) error {
	if utf8.RuneCountInString(value) > max {
		return limitedField(field, detailTooLong, max, "characters")
	}
	if hasForbiddenChars(value) {
		return invalidField(field, detailBadChars)
	}
	return nil
}

// textRule names one optional text field and its limit.
type textRule struct {
	field string
	value *string
	max   int
}

// checkTexts applies each rule whose value is present.
func checkTexts(rules ...textRule) error {
	for _, rule := range rules {
		if rule.value == nil {
			continue
		}
		if err := checkText(rule.field, *rule.value, rule.max); err != nil {
			return err
		}
	}
	return nil
}

var schemePrefix = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9+.\-]*:`)
var portSuffix = regexp.MustCompile(`^\d+(?:[/?#]|$)`)

// hasURLScheme reports whether value starts with a URL scheme. "example.com:80/path"
// and "localhost:3000" are a host with a port, not a scheme; only a dotted name or
// localhost before the colon is read that way, so "javascript:1/alert(1)" is still a scheme.
func hasURLScheme(value string) bool {
	prefix := schemePrefix.FindString(value)
	if prefix == "" {
		return false
	}
	host := strings.ToLower(strings.TrimSuffix(prefix, ":"))
	looksLikeHost := host == "localhost" || strings.Contains(host, ".")
	return !looksLikeHost || !portSuffix.MatchString(value[len(prefix):])
}

// isWebURL accepts an http or https address, or a value without any scheme (a
// bare "example.com/job"), and refuses every other scheme such as javascript:,
// data:, and file:, a missing host, and addresses that start with a slash.
func isWebURL(value string) bool {
	if hasURLScheme(value) {
		parsed, err := url.Parse(value)
		if err != nil {
			return false
		}
		scheme := strings.ToLower(parsed.Scheme)
		return (scheme == "http" || scheme == "https") && parsed.Hostname() != ""
	}
	return !strings.HasPrefix(value, "/") && !strings.HasPrefix(value, `\`)
}

// checkWebURL validates an optional link; an empty value clears the field.
func checkWebURL(field string, value *string) error {
	if value == nil {
		return nil
	}
	raw := strings.TrimSpace(*value)
	if raw == "" {
		return nil
	}
	if err := checkText(field, raw, MaxURLRunes); err != nil {
		return err
	}
	if strings.ContainsAny(raw, "\t\r\n") || !isWebURL(raw) {
		return invalidField(field, detailBadURL)
	}
	return nil
}

// SanitizeText removes control characters (other than tab, newline, and carriage return) and
// invalid UTF-8 from untrusted text, then keeps at most max characters.
func SanitizeText(value string, max int) string {
	clean := strings.Map(func(char rune) rune {
		if (char < 0x20 && char != '\t' && char != '\n' && char != '\r') || char == 0x7f {
			return -1
		}
		return char
	}, strings.ToValidUTF8(value, ""))
	return trimmedRunes(clean, max)
}

// ValidWebURL reports whether value is an empty or acceptable link, as checkWebURL decides.
func ValidWebURL(value string) bool {
	return checkWebURL("link", &value) == nil
}

// ValidCompanyDomain reports whether value is an empty or acceptable company domain, as checkDomain decides.
func ValidCompanyDomain(value string) bool {
	return checkDomain("company_domain", &value) == nil
}

// checkDomain validates an optional company domain: a plain hostname, with an
// optional http:// or https:// prefix and trailing slash that the logo lookup
// also accepts. An empty value clears the field.
func checkDomain(field string, value *string) error {
	if value == nil {
		return nil
	}
	raw := strings.TrimSpace(*value)
	if raw == "" {
		return nil
	}
	if err := checkText(field, raw, MaxDomainRunes+len("https://")+1); err != nil {
		return err
	}
	host := strings.ToLower(raw)
	host = strings.TrimPrefix(strings.TrimPrefix(host, "https://"), "http://")
	host = strings.TrimSuffix(host, "/")
	if !validLogoHostname(host) {
		return invalidField(field, detailBadDomain)
	}
	return nil
}

// isIDChar reports a printable ASCII character other than a space, slash, or backslash.
func isIDChar(char rune) bool {
	return char > 0x20 && char < 0x7f && char != '/' && char != '\\'
}

// ValidateID refuses a record identifier that is empty, longer than
// MaxIDRunes, "." or "..", or holds a space, control character, slash, or
// non-ASCII character. Generated identifiers are UUIDs; the rule stays loose
// because backups keep the identifiers they were saved with.
func ValidateID(field, id string) error {
	if len(id) == 0 || len(id) > MaxIDRunes || id == "." || id == ".." || strings.ContainsFunc(id, func(char rune) bool { return !isIDChar(char) }) {
		return invalidField(field, detailBadID)
	}
	return nil
}

// checkOptionalID validates an identifier that may be blank to clear a link.
func checkOptionalID(field string, id *string) error {
	if id == nil || strings.TrimSpace(*id) == "" {
		return nil
	}
	return ValidateID(field, strings.TrimSpace(*id))
}

// checkIDList validates a list of identifiers of at most max entries.
func checkIDList(field string, ids []string, max int) error {
	if len(ids) > max {
		return limitedField(field, detailTooMany, max, "items")
	}
	for _, id := range ids {
		if err := ValidateID(field, id); err != nil {
			return err
		}
	}
	return nil
}

// checkInterviewers validates a panel: its size and every name, role, and note.
func checkInterviewers(field string, panel []models.Interviewer) error {
	if len(panel) > MaxInterviewers {
		return limitedField(field, detailTooMany, MaxInterviewers, "items")
	}
	for index := range panel {
		member := &panel[index]
		if err := checkTexts(
			textRule{field + ".name", &member.Name, MaxShortTextRunes},
			textRule{field + ".role", &member.Role, MaxShortTextRunes},
			textRule{field + ".notes", &member.Notes, MaxLongTextRunes},
		); err != nil {
			return err
		}
	}
	return nil
}

// checkSalaryBound validates an optional salary bound.
func checkSalaryBound(field string, value *int64) error {
	if value != nil && (*value < 0 || *value > MaxSalary) {
		return limitedField(field, detailBadNumber, MaxSalary, "units")
	}
	return nil
}

// ValidateJobFilters validates the status and search text of a job list request.
func ValidateJobFilters(status, search string) error {
	if status != "" && status != "all" {
		if err := validateJobStatus(models.JobStatus(status)); err != nil {
			return err
		}
	}
	return checkText("search", search, MaxQueryRunes)
}

var driveIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

// ValidateDriveFolder validates the backup folder a user picked; an empty ID means the Drive root.
func ValidateDriveFolder(id, name string) error {
	if id != "" && !driveIDPattern.MatchString(id) {
		return invalidField("folder_id", detailBadID)
	}
	return checkText("folder_name", name, MaxShortTextRunes)
}

// ValidateQueryText validates one free-text query parameter against MaxQueryRunes.
func ValidateQueryText(field, value string) error {
	return checkText(field, value, MaxQueryRunes)
}

// ValidateUploadFilename refuses a file name over MaxFilenameBytes or holding control characters.
func ValidateUploadFilename(name string) error {
	if len(name) > MaxFilenameBytes || strings.ContainsFunc(name, isControl) || !utf8.ValidString(name) {
		return ErrInvalidFilename
	}
	return nil
}

func isControl(char rune) bool { return char < 0x20 || char == 0x7f }

// blockedAttachmentExtensions are file types that run code when opened.
var blockedAttachmentExtensions = map[string]bool{
	".exe": true, ".msi": true, ".bat": true, ".cmd": true, ".com": true, ".scr": true, ".dll": true,
	".ps1": true, ".vbs": true, ".jar": true, ".sh": true, ".app": true, ".apk": true,
}

// ValidateAttachmentName applies the filename rules and refuses program and script file types.
func ValidateAttachmentName(name string) error {
	if err := ValidateUploadFilename(name); err != nil {
		return err
	}
	if blockedAttachmentExtensions[strings.ToLower(extensionOf(name))] {
		return ErrAttachmentFileType
	}
	return nil
}

// ValidateCVName applies the filename rules and requires a .pdf extension.
func ValidateCVName(name string) error {
	if err := ValidateUploadFilename(name); err != nil {
		return err
	}
	if strings.ToLower(extensionOf(name)) != ".pdf" {
		return ErrCVFileType
	}
	return nil
}

func extensionOf(name string) string {
	index := strings.LastIndexByte(name, '.')
	if index < 0 {
		return ""
	}
	return name[index:]
}
