package handlers

import (
	"bytes"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"

	"war-room/backend/pkg/jobimport"
	"war-room/backend/pkg/service"
)

// TestRegressionAssignCVVersionRefusesOversizedBody fails when PUT
// /api/jobs/{id}/cv-version reads its body without the shared JSON size cap.
func TestRegressionAssignCVVersionRefusesOversizedBody(t *testing.T) {
	fixture := newCVHandlerFixture(t)
	body := `{"version_id":null,"padding":"` + strings.Repeat("x", maxJSONBodyBytes) + `"}`
	recorder := httptest.NewRecorder()
	request := withUserID(httptest.NewRequest(http.MethodPut, "/api/jobs/job-1/cv-version", strings.NewReader(body)), testUserID)
	request.SetPathValue("id", "job-1")
	fixture.handler.handleAssignCVVersion(recorder, request)
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("oversized assignment status=%d, want 400: %s", recorder.Code, recorder.Body.String())
	}
}

func hostileJSONRequest(method, path, body string) *http.Request {
	request := withUserID(httptest.NewRequest(method, path, strings.NewReader(body)), testUserID)
	request.Header.Set("Content-Type", "application/json")
	return request
}

func hostileUploadRequest(t *testing.T, path, filename string, fields map[string]string) *http.Request {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	for name, value := range fields {
		if err := writer.WriteField(name, value); err != nil {
			t.Fatal(err)
		}
	}
	part, err := writer.CreateFormFile("file", filename)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = part.Write([]byte("%PDF-1.4 data"))
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	request := withUserID(httptest.NewRequest(http.MethodPost, path, &body), testUserID)
	request.Header.Set("Content-Type", writer.FormDataContentType())
	return request
}

func requireJobCount(t *testing.T, fixture cvHandlerFixture, want int) {
	t.Helper()
	jobs, err := fixture.repo.GetAllJobs(testUserID, "", "")
	if err != nil || len(jobs) != want {
		t.Fatalf("jobs=%d err=%v, want %d", len(jobs), err, want)
	}
}

// TestRegressionJobTextLengthAndLinkSchemeAreRefusedOverHTTP fails when the job
// routes store an over-long field or a link that is not http or https.
func TestRegressionJobTextLengthAndLinkSchemeAreRefusedOverHTTP(t *testing.T) {
	fixture := newCVHandlerFixture(t)
	for name, body := range map[string]string{
		"over-long title":  `{"company_name":"A","position_title":"` + strings.Repeat("x", 201) + `"}`,
		"javascript link":  `{"company_name":"A","position_title":"x","job_post_url":"javascript:alert(1)"}`,
		"data application": `{"company_name":"A","position_title":"x","application_url":"data:text/html,x"}`,
		"file domain":      `{"company_name":"A","position_title":"x","company_domain":"file:///etc/passwd"}`,
		"control char":     `{"company_name":"A","position_title":"a\u0000b"}`,
	} {
		recorder := httptest.NewRecorder()
		fixture.handler.handleCreateJob(recorder, hostileJSONRequest(http.MethodPost, "/api/jobs", body))
		if recorder.Code != http.StatusBadRequest {
			t.Fatalf("%s: status=%d: %s", name, recorder.Code, recorder.Body.String())
		}
	}
	requireJobCount(t, fixture, 1)
	recorder := httptest.NewRecorder()
	request := hostileJSONRequest(http.MethodPut, "/api/jobs/job-1", `{"job_post_url":"javascript:alert(1)"}`)
	request.SetPathValue("id", "job-1")
	fixture.handler.handleUpdateJob(recorder, request)
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("update with a javascript link: status=%d", recorder.Code)
	}
}

// TestRegressionQueryStringsAreBounded fails when the job list or the logo
// route accepts a long or unknown value.
func TestRegressionQueryStringsAreBounded(t *testing.T) {
	fixture := newCVHandlerFixture(t)
	for name, query := range map[string]string{
		"long search":      "search=" + strings.Repeat("q", 201),
		"unknown status":   "status=archived",
		"control in query": "search=a%00b",
	} {
		recorder := httptest.NewRecorder()
		fixture.handler.handleListJobs(recorder, withUserID(httptest.NewRequest(http.MethodGet, "/api/jobs?"+query, nil), testUserID))
		if recorder.Code != http.StatusBadRequest {
			t.Fatalf("%s: status=%d: %s", name, recorder.Code, recorder.Body.String())
		}
	}
	recorder := httptest.NewRecorder()
	fixture.handler.handleGetCompanyLogo(recorder, httptest.NewRequest(http.MethodGet, "/api/company-logo?company="+strings.Repeat("c", 201), nil))
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("long company: status=%d", recorder.Code)
	}
}

// TestRegressionUploadTypeAndFilenameAreRefusedOverHTTP fails when a CV or
// attachment upload accepts a wrong type or an unsafe file name.
func TestRegressionUploadTypeAndFilenameAreRefusedOverHTTP(t *testing.T) {
	fixture := newCVHandlerFixture(t)
	for _, name := range []string{"cv.txt", "cv.html", "cv", strings.Repeat("a", 300) + ".pdf"} {
		recorder := httptest.NewRecorder()
		fixture.handler.handleUploadCVVersion(recorder, hostileUploadRequest(t, "/api/cv/versions", name, nil))
		if recorder.Code != http.StatusBadRequest {
			t.Fatalf("CV %q: status=%d: %s", name, recorder.Code, recorder.Body.String())
		}
	}
	versions, err := fixture.repo.ListCVVersions(testUserID)
	if err != nil || len(versions) != 0 {
		t.Fatalf("versions=%v err=%v", versions, err)
	}
	for _, name := range []string{"setup.exe", "run.sh", strings.Repeat("a", 300) + ".txt"} {
		recorder := httptest.NewRecorder()
		fixture.handler.handleUploadAttachment(recorder, hostileUploadRequest(t, "/api/attachments", name, map[string]string{"job_id": "job-1"}))
		if recorder.Code != http.StatusBadRequest {
			t.Fatalf("attachment %q: status=%d: %s", name, recorder.Code, recorder.Body.String())
		}
	}
	entries, err := os.ReadDir(fixture.handler.cfg.AttachmentsDir)
	if err != nil || len(entries) != 0 {
		t.Fatalf("attachments stored: %d err=%v", len(entries), err)
	}
}

// TestRegressionMalformedPathIdentifiersAreRefused fails when a route reaches
// its handler with a malformed {id}.
func TestRegressionMalformedPathIdentifiersAreRefused(t *testing.T) {
	reached := false
	guarded := withValidID(func(http.ResponseWriter, *http.Request) { reached = true })
	for _, id := range []string{"bad id", strings.Repeat("a", 129), "a\x00b", "a/b", ".."} {
		recorder := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodGet, "/api/jobs/x", nil)
		request.SetPathValue("id", id)
		guarded(recorder, request)
		if recorder.Code != http.StatusBadRequest || reached {
			t.Fatalf("id %q: status=%d reached=%v", id, recorder.Code, reached)
		}
	}
	request := httptest.NewRequest(http.MethodGet, "/api/jobs/x", nil)
	request.SetPathValue("id", "3f2a9c1e-6b1d-4c8e-9a2f-0d5e7b1c4a90")
	guarded(httptest.NewRecorder(), request)
	if !reached {
		t.Fatal("a well-formed identifier did not reach the handler")
	}
}

// TestRegressionImportedDraftIsSanitized fails when a draft read from a third-party
// page keeps control characters, over-long text, an unsafe link, or an unusable domain.
func TestRegressionImportedDraftIsSanitized(t *testing.T) {
	draft := &jobimport.Posting{
		PositionTitle: "Engineer\x00" + strings.Repeat("x", 300), CompanyName: "Acme\x07", KeywordNote: "Remote\x1b",
		CompanyOverview: "Line one\r\nLine\x01 two", JobPostURL: "javascript:1/alert(1)", ApplicationURL: "https://acme.example/apply",
		CompanyDomain: "127.0.0.1",
	}
	clean := sanitizeDraft(draft)
	if strings.ContainsAny(clean.PositionTitle+clean.CompanyName+clean.KeywordNote+clean.CompanyOverview, "\x00\x01\x07\x1b") {
		t.Fatalf("control characters remain: %+v", clean)
	}
	if len([]rune(clean.PositionTitle)) != service.MaxShortTextRunes || clean.CompanyOverview != "Line one\r\nLine two" {
		t.Fatalf("text was not cut or cleaned: %q %q", clean.PositionTitle, clean.CompanyOverview)
	}
	if clean.JobPostURL != "" || clean.CompanyDomain != "" || clean.ApplicationURL != "https://acme.example/apply" {
		t.Fatalf("links were not checked: %+v", clean)
	}
	if draft.JobPostURL == "" {
		t.Fatal("the cached draft must not be changed")
	}
}

// TestRegressionOAuthCallbackParametersAreBounded fails when the callback accepts a
// state, code, or error parameter longer than maxOAuthParameterBytes.
func TestRegressionOAuthCallbackParametersAreBounded(t *testing.T) {
	long := strings.Repeat("x", maxOAuthParameterBytes+1)
	for _, name := range []string{"state", "code", "error"} {
		if !oauthParametersTooLong(url.Values{name: {long}}) {
			t.Errorf("a %s parameter of %d bytes was accepted", name, len(long))
		}
		if oauthParametersTooLong(url.Values{name: {long[:maxOAuthParameterBytes]}}) {
			t.Errorf("a %s parameter at the limit was refused", name)
		}
	}
	if oauthParametersTooLong(url.Values{"unrelated": {long}}) || oauthParametersTooLong(nil) {
		t.Error("an unrelated parameter must not be checked")
	}
}
