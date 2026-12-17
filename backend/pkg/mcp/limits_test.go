package mcp

import (
	"context"
	"strconv"
	"strings"
	"testing"

	"war-room/backend/pkg/service"
)

// TestInstructionsStateEveryInputLimit fails when the instructions an agent
// reads drift from the limits the service enforces.
func TestInstructionsStateEveryInputLimit(t *testing.T) {
	jobs, _ := newJobService(t)
	session, _ := connect(t, jobs, ownerID)
	instructions := session.InitializeResult().Instructions
	for name, limit := range map[string]int{
		"short text": service.MaxShortTextRunes, "long text": service.MaxLongTextRunes, "link": service.MaxURLRunes,
		"identifier": service.MaxIDRunes, "search": service.MaxQueryRunes, "interviewers": service.MaxInterviewers,
		"technology ids": service.MaxTechnologyIDs,
	} {
		if !strings.Contains(instructions, strconv.Itoa(limit)) {
			t.Errorf("instructions do not state the %s limit %d:\n%s", name, limit, instructions)
		}
	}
	for _, phrase := range []string{"http or https", "plain hostname", "control characters", "names the field"} {
		if !strings.Contains(instructions, phrase) {
			t.Errorf("instructions do not mention %q", phrase)
		}
	}
}

// TestToolsThatWriteTextPointToTheLimits fails when a tool that stores text omits the pointer to the limits.
func TestToolsThatWriteTextPointToTheLimits(t *testing.T) {
	jobs, _ := newJobService(t)
	session, _ := connect(t, jobs, ownerID)
	result, err := session.ListTools(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	writers := map[string]bool{"list_jobs": true, "create_job": true, "update_job": true, "create_stage": true,
		"update_stage": true, "create_question": true, "update_question": true, "create_technology": true,
		"update_technology": true, "create_search_period": true, "update_search_period": true}
	for _, tool := range result.Tools {
		if got := strings.Contains(tool.Description, "limits are listed in the server instructions"); got != writers[tool.Name] {
			t.Errorf("tool %s: points to the limits = %v, want %v", tool.Name, got, writers[tool.Name])
		}
	}
}

// TestHostileArgumentsAreRefusedWithAMessageNamingTheField fails when a tool
// stores over-long text, an unsafe link, or a malformed identifier.
func TestHostileArgumentsAreRefusedWithAMessageNamingTheField(t *testing.T) {
	jobs, _ := newJobService(t)
	session, _ := connect(t, jobs, ownerID)
	for _, test := range []struct {
		tool  string
		args  map[string]any
		field string
	}{
		{"create_job", map[string]any{"company_name": "A", "position_title": strings.Repeat("x", 201)}, "position_title"},
		{"create_job", map[string]any{"company_name": "A", "position_title": "x", "job_post_url": "javascript:alert(1)"}, "job_post_url"},
		{"create_job", map[string]any{"company_name": "A", "position_title": "x", "company_domain": "file:///etc"}, "company_domain"},
		{"get_job", map[string]any{"id": "../../etc/passwd"}, "id"},
		{"list_jobs", map[string]any{"search": strings.Repeat("q", 201)}, "search"},
		{"update_stage", map[string]any{"id": "x", "changes": map[string]any{"meeting_url": "data:,x"}}, "meeting_url"},
	} {
		_, message := call(t, session, test.tool, test.args)
		if !strings.Contains(message, test.field) || !strings.Contains(message, "invalid field value") {
			t.Errorf("%s: message %q does not name %s", test.tool, message, test.field)
		}
	}
}
