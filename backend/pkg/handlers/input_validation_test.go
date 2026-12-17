package handlers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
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
