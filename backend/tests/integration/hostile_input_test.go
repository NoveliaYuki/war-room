package backend_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

// These tests walk every registered API route and every MCP tool with input an
// attacker or a broken client could send. Each refusal must carry the expected
// status and leave the stored data exactly as it was. A route or tool added
// without a case, or without a recorded reason, fails the walk.

var routeRegistration = regexp.MustCompile(`mux\.HandleFunc\("([A-Z]+ /[^"]*)"`)

var mcpRegistration = regexp.MustCompile(`mux\.Handle\(method\+" (/api/mcp)"`)

// routesWithoutInput records why a route takes no input a client could make hostile.
var routesWithoutInput = map[string]string{
	"GET /":                           "serves the static files and takes no parameters",
	"GET /api/health":                 "reports health and takes no parameters",
	"GET /api/jobs/counts":            "counts the signed-in user's jobs and takes no parameters",
	"GET /api/search-periods":         "lists the signed-in user's periods and takes no parameters",
	"GET /api/technologies":           "lists the signed-in user's technologies and takes no parameters",
	"GET /api/meetings":               "lists the signed-in user's meetings and takes no parameters",
	"GET /api/cv/versions":            "lists the signed-in user's CV versions and takes no parameters",
	"GET /api/backup/export":          "exports the signed-in user's data and takes no parameters",
	"GET /api/auth/me":                "describes the session and takes no parameters",
	"POST /api/auth/signout":          "ends the session and reads no body",
	"GET /api/account/avatar":         "serves the signed-in user's own image and takes no parameters",
	"DELETE /api/account/avatar":      "removes the signed-in user's own image and takes no parameters",
	"GET /api/google/status":          "reports the Drive connection and takes no parameters",
	"GET /api/google/connect":         "redirects to Google and takes no parameters",
	"POST /api/google/revoke":         "revokes the Drive connection and reads no body",
	"GET /api/google/picker-token":    "returns the user's own Drive token and takes no parameters",
	"POST /api/google/backup":         "starts a backup of the user's own data and reads no body",
	"GET /api/google/backup-schedule": "reads the user's own schedule and takes no parameters",
	"GET /api/mcp":                    "the stateless MCP endpoint answers GET without reading input",
	"DELETE /api/mcp":                 "the stateless MCP endpoint answers DELETE without reading input",
}

// hostileRoutes lists, for each route that takes input, the requests that must be refused.
var hostileRoutes = buildHostileRoutes()

func buildHostileRoutes() map[string][]hostileCase {
	routes := map[string][]hostileCase{
		"GET /api/jobs": {
			{name: "unknown status", method: http.MethodGet, path: "/api/jobs?status=archived", want: http.StatusBadRequest},
			{name: "status with SQL", method: http.MethodGet, path: "/api/jobs?status=waiting%27%20OR%201%3D1", want: http.StatusBadRequest},
			{name: "search too long", method: http.MethodGet, path: "/api/jobs?search=" + longQuery, want: http.StatusBadRequest},
			{name: "control character in the search", method: http.MethodGet, path: "/api/jobs?search=a%00b", want: http.StatusBadRequest},
		},
		"POST /api/jobs": jobCases(http.MethodPost, "/api/jobs"),
		"POST /api/jobs/import-preview": {
			jsonCase("body over 256 KiB", http.MethodPost, "/api/jobs/import-preview", importBig),
			jsonCase("wrong JSON type", http.MethodPost, "/api/jobs/import-preview", `{"url":5}`),
			jsonCase("javascript link", http.MethodPost, "/api/jobs/import-preview", `{"url":"javascript:alert(1)"}`),
			jsonCase("plain http link", http.MethodPost, "/api/jobs/import-preview", `{"url":"http://127.0.0.1/admin"}`),
		},
		"PUT /api/jobs/reorder":                     reorderCases("/api/jobs/reorder", ""),
		"GET /api/jobs/{id}":                        badIDCases(http.MethodGet, "/api/jobs/{id}"),
		"PUT /api/jobs/{id}":                        joinCases(jobCases(http.MethodPut, "/api/jobs/{job}"), badIDCases(http.MethodPut, "/api/jobs/{id}")),
		"DELETE /api/jobs/{id}":                     badIDCases(http.MethodDelete, "/api/jobs/{id}"),
		"POST /api/search-periods":                  periodCases(http.MethodPost, "/api/search-periods"),
		"PUT /api/search-periods/{id}":              joinCases(periodCases(http.MethodPut, "/api/search-periods/{period}"), badIDCases(http.MethodPut, "/api/search-periods/{id}")),
		"DELETE /api/search-periods/{id}":           badIDCases(http.MethodDelete, "/api/search-periods/{id}"),
		"POST /api/technologies":                    technologyCases(http.MethodPost, "/api/technologies"),
		"PUT /api/technologies/{id}":                joinCases(technologyCases(http.MethodPut, "/api/technologies/{technology}"), badIDCases(http.MethodPut, "/api/technologies/{id}")),
		"DELETE /api/technologies/{id}":             badIDCases(http.MethodDelete, "/api/technologies/{id}"),
		"DELETE /api/technologies/{id}/assignments": badIDCases(http.MethodDelete, "/api/technologies/{id}/assignments"),
	}
	for route, cases := range hostileStageAndQuestionRoutes() {
		routes[route] = cases
	}
	for route, cases := range hostileFileRoutes() {
		routes[route] = cases
	}
	for route, cases := range googleCases() {
		routes[route] = cases
	}
	return routes
}

func hostileStageAndQuestionRoutes() map[string][]hostileCase {
	stageCreate := joinCases(stageUpdateCases(http.MethodPost, "/api/stages")[:2], []hostileCase{
		jsonCase("unknown stage type", http.MethodPost, "/api/stages", `{"job_id":"{job}","stage_type":"Lunch"}`),
		jsonCase("job id with a space", http.MethodPost, "/api/stages", `{"job_id":"`+badIDBody+`","stage_type":"HR"}`),
		jsonCase("title too long", http.MethodPost, "/api/stages", `{"job_id":"{job}","stage_type":"HR","custom_title":"`+longName+`"}`),
		jsonCase("51 interviewers", http.MethodPost, "/api/stages", `{"job_id":"{job}","stage_type":"HR","interviewers":`+manyPeople+`}`),
	})
	questionCreate := joinCases(questionBodyCases(http.MethodPost, "/api/questions"), []hostileCase{
		jsonCase("stage id with a space", http.MethodPost, "/api/questions", `{"stage_id":"`+badIDBody+`","question":"x"}`),
		jsonCase("blank question", http.MethodPost, "/api/questions", `{"stage_id":"{stage}","question":"  "}`),
	})
	return map[string][]hostileCase{
		"POST /api/stages":                 stageCreate,
		"PUT /api/stages/reorder":          reorderCases("/api/stages/reorder", "job_id"),
		"PUT /api/stages/{id}/schedule":    joinCases(scheduleCases("/api/stages/{stage}/schedule"), badIDCases(http.MethodPut, "/api/stages/{id}/schedule")),
		"PUT /api/stages/{id}/set-current": badIDCases(http.MethodPut, "/api/stages/{id}/set-current"),
		"PUT /api/stages/{id}":             joinCases(stageUpdateCases(http.MethodPut, "/api/stages/{stage}"), badIDCases(http.MethodPut, "/api/stages/{id}")),
		"DELETE /api/stages/{id}":          badIDCases(http.MethodDelete, "/api/stages/{id}"),
		"POST /api/questions":              questionCreate,
		"PUT /api/questions/reorder":       reorderCases("/api/questions/reorder", "stage_id"),
		"PUT /api/questions/{id}":          joinCases(questionBodyCases(http.MethodPut, "/api/questions/{question}"), badIDCases(http.MethodPut, "/api/questions/{id}")),
		"DELETE /api/questions/{id}":       badIDCases(http.MethodDelete, "/api/questions/{id}"),
		"POST /api/mcp":                    {jsonCase("body over 1 MiB", http.MethodPost, "/api/mcp", bigJSON)},
	}
}

func hostileFileRoutes() map[string][]hostileCase {
	return map[string][]hostileCase{
		"POST /api/attachments":              uploadAttachmentCases(),
		"GET /api/attachments/{id}/download": badIDCases(http.MethodGet, "/api/attachments/{id}/download"),
		"DELETE /api/attachments/{id}":       badIDCases(http.MethodDelete, "/api/attachments/{id}"),
		"POST /api/cv/versions":              uploadCVCases(),
		"GET /api/cv/versions/{id}/download": badIDCases(http.MethodGet, "/api/cv/versions/{id}/download"),
		"DELETE /api/cv/versions/{id}":       badIDCases(http.MethodDelete, "/api/cv/versions/{id}"),
		"PUT /api/jobs/{id}/cv-version": joinCases(badIDCases(http.MethodPut, "/api/jobs/{id}/cv-version"), []hostileCase{
			jsonCase("body over 1 MiB", http.MethodPut, "/api/jobs/{job}/cv-version", bigJSON),
			jsonCase("wrong JSON type", http.MethodPut, "/api/jobs/{job}/cv-version", `{"version_id":5}`),
			jsonCase("version id with a space", http.MethodPut, "/api/jobs/{job}/cv-version", `{"version_id":"`+badIDBody+`"}`),
		}),
		"POST /api/account/avatar": uploadAvatarCases(),
		"POST /api/backup/import":  backupImportCases(),
		"GET /api/company-logo":    logoCases(),
	}
}

// hostileEnv is a signed-in API with one record of every kind, so a refusal
// can be told apart from a missing record.
type hostileEnv struct {
	stack  integrationStack
	client *http.Client
	ids    *strings.Replacer
	jobID  string
}

func newHostileEnv(t *testing.T) hostileEnv {
	t.Helper()
	stack := newIntegrationStack(t)
	t.Cleanup(stack.cleanup)
	stack.cfg.JobImportEnabled = true
	client := *stack.server.Client()
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	env := hostileEnv{stack: stack, client: &client}
	job := env.seed(t, "/api/jobs", `{"company_name":"Acme","position_title":"Engineer","create_default_stages":true}`)
	stage := job["stages"].([]any)[0].(map[string]any)["id"].(string)
	question := env.seed(t, "/api/questions", `{"stage_id":"`+stage+`","question":"Why?"}`)
	technology := env.seed(t, "/api/technologies", `{"name":"Go"}`)
	period := env.seed(t, "/api/search-periods", `{"name":"Spring","start_date":"2020-03-01","end_date":"2020-05-31"}`)
	cv := uploadTestCV(t, &client, stack.server.URL, "resume.pdf", "owner CV bytes")
	body, contentType := attachmentUploadBody(t, job["id"].(string), "", "note.txt", []byte("note"))
	response := env.do(t, http.MethodPost, "/api/attachments", body, contentType)
	closeIntegrationResource(t, response.Body)
	requireStatus(t, response, http.StatusCreated)
	env.jobID = job["id"].(string)
	env.ids = strings.NewReplacer("{job}", env.jobID, "{stage}", stage, "{question}", question["id"].(string),
		"{technology}", technology["id"].(string), "{period}", period["id"].(string), "{cv}", cv.ID)
	return env
}

func (e hostileEnv) do(t *testing.T, method, path string, body io.Reader, contentType string) *http.Response {
	t.Helper()
	request, err := http.NewRequest(method, e.stack.server.URL+path, body)
	if err != nil {
		t.Fatal(err)
	}
	if contentType != "" {
		request.Header.Set("Content-Type", contentType)
	}
	response, err := e.client.Do(request)
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	return response
}

func (e hostileEnv) seed(t *testing.T, path, body string) map[string]any {
	t.Helper()
	response := e.do(t, http.MethodPost, path, strings.NewReader(body), "application/json")
	defer closeIntegrationResource(t, response.Body)
	requireStatus(t, response, http.StatusCreated)
	var created map[string]any
	mustDecode(t, response, &created)
	return created
}

// snapshot captures everything a refused request must leave untouched: the
// user's records as the API shows them, and the files on disk.
func (e hostileEnv) snapshot(t *testing.T) string {
	t.Helper()
	var state strings.Builder
	for _, path := range []string{"/api/jobs", "/api/jobs/" + e.jobID, "/api/technologies", "/api/search-periods", "/api/cv/versions", "/api/meetings"} {
		response := e.do(t, http.MethodGet, path, nil, "")
		data, err := io.ReadAll(response.Body)
		closeIntegrationResource(t, response.Body)
		if err != nil || response.StatusCode != http.StatusOK {
			t.Fatalf("snapshot %s: status %d err %v", path, response.StatusCode, err)
		}
		state.WriteString(path + "\n" + string(data) + "\n")
	}
	for _, directory := range []string{e.stack.cfg.AttachmentsDir, e.stack.cfg.CVDir, e.stack.cfg.LogosDir} {
		entries, err := os.ReadDir(directory)
		if err != nil {
			t.Fatal(err)
		}
		names := make([]string, 0, len(entries))
		for _, entry := range entries {
			names = append(names, entry.Name())
		}
		slices.Sort(names)
		fmt.Fprintf(&state, "%s: %v\n", filepath.Base(directory), names)
	}
	return state.String()
}

func (e hostileEnv) send(t *testing.T, c hostileCase) *http.Response {
	t.Helper()
	path := e.ids.Replace(c.path)
	if c.upload == nil {
		return e.do(t, c.method, path, strings.NewReader(e.ids.Replace(c.body)), contentTypeOf(c))
	}
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	for name, value := range c.upload.fields {
		if err := writer.WriteField(name, e.ids.Replace(value)); err != nil {
			t.Fatal(err)
		}
	}
	part, err := writer.CreateFormFile(c.upload.field, c.upload.filename)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = io.WriteString(part, c.upload.content)
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return e.do(t, c.method, path, &body, writer.FormDataContentType())
}

func contentTypeOf(c hostileCase) string {
	if c.body == "" {
		return ""
	}
	return "application/json"
}

// registeredRoutes reads the route table the handlers register, as the MCP
// route test does, and adds the MCP endpoint that registers each method in a loop.
func registeredRoutes(t *testing.T) map[string]bool {
	t.Helper()
	files, err := filepath.Glob(filepath.Join("..", "..", "pkg", "handlers", "*.go"))
	if err != nil || len(files) == 0 {
		t.Fatalf("find handler sources: %v", err)
	}
	routes := map[string]bool{}
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		source, err := os.ReadFile(file) // #nosec G304 -- reads this repository's handler sources.
		if err != nil {
			t.Fatal(err)
		}
		for _, match := range routeRegistration.FindAllStringSubmatch(string(source), -1) {
			routes[match[1]] = true
		}
		for _, match := range mcpRegistration.FindAllStringSubmatch(string(source), -1) {
			for _, method := range []string{http.MethodGet, http.MethodPost, http.MethodDelete} {
				routes[method+" "+match[1]] = true
			}
		}
	}
	if len(routes) < 50 {
		t.Fatalf("found only %d routes; the route patterns no longer match the handlers", len(routes))
	}
	return routes
}

// TestEveryRouteIsHostileInputTestedOrExplained fails when a route has neither
// a hostile-input case nor a recorded reason, or when a listed route is gone.
func TestEveryRouteIsHostileInputTestedOrExplained(t *testing.T) {
	routes := registeredRoutes(t)
	for route := range routes {
		_, tested := hostileRoutes[route]
		reason, explained := routesWithoutInput[route]
		switch {
		case tested && explained:
			t.Errorf("%s is listed both with hostile cases and without input", route)
		case !tested && !explained:
			t.Errorf("%s has no hostile-input case: add one in hostile_cases_test.go, or record why it takes no input in routesWithoutInput", route)
		case explained && strings.TrimSpace(reason) == "":
			t.Errorf("%s has a blank reason", route)
		}
	}
	reportStaleRoutes(t, routes)
	t.Logf("%d routes: %d with hostile cases, %d with a recorded reason", len(routes), len(hostileRoutes), len(routesWithoutInput))
}

// reportStaleRoutes fails for listed routes the handlers no longer register and for empty case lists.
func reportStaleRoutes(t *testing.T, routes map[string]bool) {
	t.Helper()
	for _, listed := range []map[string]bool{keys(hostileRoutes), keys(routesWithoutInput)} {
		for route := range listed {
			if !routes[route] {
				t.Errorf("%s is listed but no longer registered; remove it", route)
			}
		}
	}
	for route, cases := range hostileRoutes {
		if len(cases) == 0 {
			t.Errorf("%s has an empty case list", route)
		}
	}
}

func keys[V any](values map[string]V) map[string]bool {
	set := make(map[string]bool, len(values))
	for key := range values {
		set[key] = true
	}
	return set
}

// TestEveryRouteRefusesHostileInputAndStoresNothing sends every hostile case and
// requires the refusal status and an unchanged data set.
func TestEveryRouteRefusesHostileInputAndStoresNothing(t *testing.T) {
	env := newHostileEnv(t)
	routes := make([]string, 0, len(hostileRoutes))
	for route := range hostileRoutes {
		routes = append(routes, route)
	}
	slices.Sort(routes)
	for _, route := range routes {
		for _, c := range hostileRoutes[route] {
			t.Run(route+" "+c.name, func(t *testing.T) {
				assertRefused(t, env, c)
			})
		}
	}
}

func assertRefused(t *testing.T, env hostileEnv, c hostileCase) {
	t.Helper()
	before := env.snapshot(t)
	response := env.send(t, c)
	body, _ := io.ReadAll(response.Body)
	closeIntegrationResource(t, response.Body)
	if response.StatusCode != c.want {
		t.Fatalf("%s %s = %d, want %d: %.200s", c.method, c.path, response.StatusCode, c.want, body)
	}
	if c.location != "" && !strings.Contains(response.Header.Get("Location"), c.location) {
		t.Fatalf("redirected to %q, want it to contain %q", response.Header.Get("Location"), c.location)
	}
	if after := env.snapshot(t); after != before {
		t.Fatalf("%s %s changed stored data", c.method, c.path)
	}
}

// TestHostileInputHarnessAcceptsValidInput guards the walk against passing for
// the wrong reason: the same seeded records accept a valid request.
func TestHostileInputHarnessAcceptsValidInput(t *testing.T) {
	env := newHostileEnv(t)
	valid := []hostileCase{
		{method: http.MethodPut, path: "/api/jobs/{job}", body: `{"position_title":"Staff Engineer","job_post_url":"https://acme.example/jobs/1","company_domain":"acme.example"}`, want: http.StatusOK},
		{method: http.MethodPut, path: "/api/stages/{stage}", body: `{"notes":"line one\nline two","meeting_url":"https://meet.example/x"}`, want: http.StatusOK},
		{method: http.MethodPut, path: "/api/questions/{question}", body: `{"answer_notes":"` + strings.Repeat("a", 60000) + `"}`, want: http.StatusOK},
		{method: http.MethodGet, path: "/api/jobs?status=all&search=staff", want: http.StatusOK},
		{method: http.MethodPut, path: "/api/jobs/{job}/cv-version", body: `{"version_id":"{cv}"}`, want: http.StatusOK},
	}
	for _, c := range valid {
		response := env.send(t, c)
		data, _ := io.ReadAll(response.Body)
		closeIntegrationResource(t, response.Body)
		if response.StatusCode != c.want {
			t.Fatalf("%s %s = %d, want %d: %.200s", c.method, c.path, response.StatusCode, c.want, data)
		}
	}
}

// toolCase is one hostile call to an MCP tool.
type toolCase struct {
	name string
	args map[string]any
}

func repeated(char string, count int) string { return strings.Repeat(char, count) }

// toolsWithoutInput records why an MCP tool takes no input a caller could make hostile.
var toolsWithoutInput = map[string]string{
	"count_jobs":          "takes no arguments",
	"list_cv_versions":    "takes no arguments",
	"list_meetings":       "takes no arguments",
	"list_search_periods": "takes no arguments",
	"list_technologies":   "takes no arguments",
}

var hostileTools = map[string][]toolCase{
	"list_jobs": {
		{"unknown status", map[string]any{"status": "archived"}},
		{"search too long", map[string]any{"search": repeated("q", 201)}},
		{"control character in the search", map[string]any{"search": "a\x00b"}},
		{"wrong type", map[string]any{"status": 5}},
	},
	"get_job": {
		{"id with a space", map[string]any{"id": badIDBody}},
		{"path traversal", map[string]any{"id": "../../etc/passwd"}},
		{"over-long id", map[string]any{"id": repeated("i", 129)}},
	},
	"create_job": {
		{"title too long", map[string]any{"company_name": "A", "position_title": repeated("x", 201)}},
		{"description too long", map[string]any{"company_name": "A", "position_title": "x", "description": repeated("y", 100001)}},
		{"control character", map[string]any{"company_name": "A", "position_title": "a\x00b"}},
		{"javascript link", map[string]any{"company_name": "A", "position_title": "x", "job_post_url": "javascript:alert(1)"}},
		{"javascript link with a digit and a slash", map[string]any{"company_name": "A", "position_title": "x", "job_post_url": "javascript:1/alert(1)"}},
		{"file domain", map[string]any{"company_name": "A", "position_title": "x", "company_domain": "file:///etc/passwd"}},
		{"unknown status", map[string]any{"company_name": "A", "position_title": "x", "status": "archived"}},
		{"wrong type", map[string]any{"company_name": 5, "position_title": "x"}},
		{"technology id with a space", map[string]any{"company_name": "A", "position_title": "x", "technology_ids": []string{badIDBody}}},
	},
	"update_job": {
		{"id with a space", map[string]any{"id": badIDBody, "changes": map[string]any{"position_title": "x"}}},
		{"title too long", map[string]any{"id": "{job}", "changes": map[string]any{"position_title": repeated("x", 201)}}},
		{"data link", map[string]any{"id": "{job}", "changes": map[string]any{"application_url": "data:text/html,x"}}},
		{"control character", map[string]any{"id": "{job}", "changes": map[string]any{"interview_notes": "a\x00b"}}},
		{"unknown enum", map[string]any{"id": "{job}", "changes": map[string]any{"work_arrangement": "moon"}}},
	},
	"set_job_cv_version": {
		{"job id with a space", map[string]any{"id": badIDBody, "version_id": nil}},
		{"version id with a space", map[string]any{"id": "{job}", "version_id": badIDBody}},
	},
	"create_stage": {
		{"job id with a space", map[string]any{"job_id": badIDBody, "stage_type": "HR"}},
		{"unknown stage type", map[string]any{"job_id": "{job}", "stage_type": "Lunch"}},
		{"title too long", map[string]any{"job_id": "{job}", "stage_type": "HR", "custom_title": repeated("x", 201)}},
	},
	"update_stage": {
		{"id with a space", map[string]any{"id": badIDBody, "changes": map[string]any{"notes": "x"}}},
		{"javascript meeting link", map[string]any{"id": "{stage}", "changes": map[string]any{"meeting_url": "javascript:alert(1)"}}},
		{"unknown status", map[string]any{"id": "{stage}", "changes": map[string]any{"status": "done"}}},
		{"notes too long", map[string]any{"id": "{stage}", "changes": map[string]any{"notes": repeated("y", 100001)}}},
	},
	"reorder_stages": {
		{"job id with a space", map[string]any{"job_id": badIDBody, "stage_ids": []string{"a"}}},
		{"stage id with a space", map[string]any{"job_id": "{job}", "stage_ids": []string{badIDBody}}},
		{"empty list", map[string]any{"job_id": "{job}", "stage_ids": []string{}}},
	},
	"create_question": {
		{"stage id with a space", map[string]any{"stage_id": badIDBody, "question": "x"}},
		{"question too long", map[string]any{"stage_id": "{stage}", "question": repeated("y", 100001)}},
		{"control character", map[string]any{"stage_id": "{stage}", "question": "a\x00b"}},
	},
	"update_question": {
		{"id with a space", map[string]any{"id": badIDBody, "changes": map[string]any{"question": "x"}}},
		{"answer notes too long", map[string]any{"id": "{question}", "changes": map[string]any{"answer_notes": repeated("y", 100001)}}},
	},
	"reorder_questions": {
		{"stage id with a space", map[string]any{"stage_id": badIDBody, "question_ids": []string{"a"}}},
		{"question id with a space", map[string]any{"stage_id": "{stage}", "question_ids": []string{badIDBody}}},
	},
	"create_search_period": {
		{"name too long", map[string]any{"name": repeated("x", 101), "start_date": "2021-01-01"}},
		{"impossible date", map[string]any{"name": "x", "start_date": "2021-02-30"}},
		{"control character", map[string]any{"name": "a\x01b", "start_date": "2021-01-01"}},
	},
	"update_search_period": {
		{"id with a space", map[string]any{"id": badIDBody, "name": "x", "start_date": "2021-01-01"}},
		{"name too long", map[string]any{"id": "{period}", "name": repeated("x", 101), "start_date": "2021-01-01"}},
	},
	"create_technology": {
		{"name too long", map[string]any{"name": repeated("n", 81)}},
		{"21 aliases", map[string]any{"name": "x", "aliases": strings.Split(repeated("a", 21), "")}},
		{"control character", map[string]any{"name": "a\x00b"}},
	},
	"update_technology": {
		{"id with a space", map[string]any{"id": badIDBody, "name": "x"}},
		{"alias with a control character", map[string]any{"id": "{technology}", "name": "Go", "aliases": []string{"a\x00"}}},
	},
}

// TestEveryMCPToolIsHostileInputTestedOrExplained fails when a tool has neither hostile arguments nor a reason.
func TestEveryMCPToolIsHostileInputTestedOrExplained(t *testing.T) {
	stack, token, _ := newMCPStack(t)
	result, err := connectIntegrationMCP(t, stack, token).ListTools(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	offered := map[string]bool{}
	for _, tool := range result.Tools {
		offered[tool.Name] = true
		_, tested := hostileTools[tool.Name]
		_, explained := toolsWithoutInput[tool.Name]
		if tested == explained {
			t.Errorf("tool %s needs exactly one of hostile arguments or a reason (tested=%v explained=%v)", tool.Name, tested, explained)
		}
	}
	for name := range keys(hostileTools) {
		if !offered[name] {
			t.Errorf("hostile cases name %s, which the server no longer offers", name)
		}
	}
	for name := range toolsWithoutInput {
		if !offered[name] {
			t.Errorf("reason recorded for %s, which the server no longer offers", name)
		}
	}
	t.Logf("%d tools: %d with hostile cases, %d with a recorded reason", len(offered), len(hostileTools), len(toolsWithoutInput))
}

// TestEveryMCPToolRefusesHostileArgumentsAndStoresNothing calls each tool through the
// production middleware chain with hostile arguments and requires a refusal and unchanged data.
func TestEveryMCPToolRefusesHostileArgumentsAndStoresNothing(t *testing.T) {
	stack, token, _ := newMCPStack(t)
	owner := connectIntegrationMCP(t, stack, token)
	process := newOwnerProcess(t, stack, owner)
	technology := mustIntegrationTool(t, owner, "create_technology", map[string]any{"name": "Go"})
	env := hostileEnv{stack: stack, client: stack.server.Client(), jobID: process.jobID}
	ids := strings.NewReplacer("{job}", process.jobID, "{stage}", process.stageIDs[0], "{question}", process.questionIDs[0],
		"{period}", process.periodID, "{technology}", technology["id"].(string))
	names := make([]string, 0, len(hostileTools))
	for name := range hostileTools {
		names = append(names, name)
	}
	slices.Sort(names)
	for _, name := range names {
		for _, c := range hostileTools[name] {
			t.Run(name+" "+c.name, func(t *testing.T) {
				before := env.snapshot(t)
				if refused, detail := callRefused(t, owner, name, substitute(t, ids, c.args)); !refused {
					t.Fatalf("%s accepted hostile arguments: %s", name, detail)
				}
				if after := env.snapshot(t); after != before {
					t.Fatalf("%s changed stored data", name)
				}
			})
		}
	}
}

// substitute replaces the record placeholders in tool arguments.
func substitute(t *testing.T, ids *strings.Replacer, args map[string]any) map[string]any {
	t.Helper()
	encoded, err := json.Marshal(args)
	if err != nil {
		t.Fatal(err)
	}
	var out map[string]any
	if err := json.Unmarshal([]byte(ids.Replace(string(encoded))), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

// callRefused reports whether the server refused a tool call, by a tool error or a protocol error.
func callRefused(t *testing.T, session *sdk.ClientSession, name string, args map[string]any) (bool, string) {
	t.Helper()
	result, err := session.CallTool(context.Background(), &sdk.CallToolParams{Name: name, Arguments: args})
	if err != nil {
		return true, err.Error()
	}
	if result.IsError {
		return true, result.Content[0].(*sdk.TextContent).Text
	}
	output, _ := json.Marshal(result.StructuredContent)
	return false, string(output)
}
