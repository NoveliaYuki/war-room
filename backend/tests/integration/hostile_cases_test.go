package backend_test

import (
	"net/http"
	"strings"
)

// hostileCase is one malformed or hostile request and the status that refuses it.
// Path and body may name seeded records with {job}, {stage}, {question}, {technology}, {period}, and {cv}.
type hostileCase struct {
	name     string
	method   string
	path     string
	body     string
	upload   *hostileUpload
	want     int
	location string
}

// hostileUpload is a multipart body: form fields and one file part.
type hostileUpload struct {
	fields   map[string]string
	field    string
	filename string
	content  string
}

const (
	badID     = "bad%20id"
	nulID     = "a%00b"
	badIDBody = "bad id"
)

var (
	longName   = strings.Repeat("x", 201)
	longText   = strings.Repeat("y", 100001)
	longQuery  = strings.Repeat("q", 201)
	longID     = strings.Repeat("i", 129)
	bigJSON    = `{"padding":"` + strings.Repeat("p", 1<<20) + `"}`
	smallBig   = `{"padding":"` + strings.Repeat("p", 17000) + `"}`
	importBig  = `{"description":"` + strings.Repeat("p", 300000) + `"}`
	longFile   = strings.Repeat("f", 300) + ".txt"
	longPDF    = strings.Repeat("f", 300) + ".pdf"
	manyPeople = `[` + strings.Repeat(`{"name":"A","role":"B"},`, 50) + `{"name":"A","role":"B"}]`
)

func jsonCase(name, method, path, body string) hostileCase {
	return hostileCase{name: name, method: method, path: path, body: body, want: http.StatusBadRequest}
}

func badIDCases(method, path string) []hostileCase {
	return []hostileCase{
		{name: "id with a space", method: method, path: strings.Replace(path, "{id}", badID, 1), want: http.StatusBadRequest},
		{name: "id with a NUL", method: method, path: strings.Replace(path, "{id}", nulID, 1), want: http.StatusBadRequest},
		{name: "over-long id", method: method, path: strings.Replace(path, "{id}", longID, 1), want: http.StatusBadRequest},
	}
}

func upload(name, path string, spec hostileUpload) hostileCase {
	return hostileCase{name: name, method: http.MethodPost, path: path, upload: &spec, want: http.StatusBadRequest}
}

func joinCases(groups ...[]hostileCase) []hostileCase {
	var all []hostileCase
	for _, group := range groups {
		all = append(all, group...)
	}
	return all
}

// jobCases are the hostile bodies of the job create and update routes.
func jobCases(method, path string) []hostileCase {
	return []hostileCase{
		jsonCase("body over 1 MiB", method, path, bigJSON),
		jsonCase("wrong JSON type", method, path, `{"company_name":123,"position_title":"x"}`),
		jsonCase("trailing JSON value", method, path, `{"position_title":"x"} {"a":1}`),
		jsonCase("title too long", method, path, `{"company_name":"A","position_title":"`+longName+`"}`),
		jsonCase("description too long", method, path, `{"position_title":"x","description":"`+longText+`"}`),
		jsonCase("control character in the title", method, path, `{"position_title":"a\u0000b"}`),
		jsonCase("javascript link", method, path, `{"position_title":"x","job_post_url":"javascript:alert(1)"}`),
		jsonCase("javascript link with a digit and a slash", method, path, `{"position_title":"x","job_post_url":"javascript:1/alert(1)"}`),
		jsonCase("data application link", method, path, `{"position_title":"x","application_url":"data:text/html,x"}`),
		jsonCase("file company domain", method, path, `{"position_title":"x","company_domain":"file:///etc/passwd"}`),
		jsonCase("unknown status", method, path, `{"position_title":"x","status":"archived"}`),
		jsonCase("negative salary", method, path, `{"position_title":"x","salary_min":-1}`),
		jsonCase("technology id with a space", method, path, `{"position_title":"x","technology_ids":["`+badIDBody+`"]}`),
		jsonCase("51 interviewers", method, path, `{"position_title":"x","interviewers":`+manyPeople+`}`),
	}
}

func periodCases(method, path string) []hostileCase {
	return []hostileCase{
		jsonCase("body over 1 MiB", method, path, bigJSON),
		jsonCase("wrong JSON type", method, path, `{"name":5}`),
		jsonCase("name too long", method, path, `{"name":"`+longName+`","start_date":"2021-01-01"}`),
		jsonCase("control character in the name", method, path, `{"name":"a\u0001b","start_date":"2021-01-01"}`),
		jsonCase("impossible date", method, path, `{"name":"x","start_date":"2021-02-30"}`),
		jsonCase("end before start", method, path, `{"name":"x","start_date":"2021-02-02","end_date":"2021-01-01"}`),
	}
}

func technologyCases(method, path string) []hostileCase {
	manyAliases := `["` + strings.Join(strings.Split(strings.Repeat("a", 21), ""), `","`) + `"]`
	return []hostileCase{
		jsonCase("body over the 16 KiB cap", method, path, smallBig),
		jsonCase("wrong JSON type", method, path, `{"name":"x","aliases":"y"}`),
		jsonCase("name over 80 characters", method, path, `{"name":"`+strings.Repeat("n", 81)+`"}`),
		jsonCase("21 aliases", method, path, `{"name":"x","aliases":`+manyAliases+`}`),
		jsonCase("control character in an alias", method, path, `{"name":"x","aliases":["a\u0000"]}`),
	}
}

func stageUpdateCases(method, path string) []hostileCase {
	return []hostileCase{
		jsonCase("body over 1 MiB", method, path, bigJSON),
		jsonCase("wrong JSON type", method, path, `{"notes":5}`),
		jsonCase("unknown status", method, path, `{"status":"done"}`),
		jsonCase("title too long", method, path, `{"custom_title":"`+longName+`"}`),
		jsonCase("notes too long", method, path, `{"notes":"`+longText+`"}`),
		jsonCase("control character in the notes", method, path, `{"notes":"a\u0007b"}`),
		jsonCase("javascript meeting link", method, path, `{"meeting_url":"javascript:alert(1)"}`),
		jsonCase("impossible meeting date", method, path, `{"meeting_date":"2021-13-01"}`),
		jsonCase("unknown meeting type", method, path, `{"meeting_type":"hologram"}`),
		jsonCase("51 interviewers", method, path, `{"interviewers":`+manyPeople+`}`),
	}
}

func scheduleCases(path string) []hostileCase {
	method := http.MethodPut
	return []hostileCase{
		jsonCase("body over 1 MiB", method, path, bigJSON),
		jsonCase("wrong JSON type", method, path, `{"meeting_date":20210101}`),
		jsonCase("impossible date", method, path, `{"meeting_date":"2021-02-30","meeting_time":"10:00"}`),
		jsonCase("data meeting link", method, path, `{"meeting_date":"2021-02-02","meeting_time":"10:00","meeting_url":"data:,x"}`),
		jsonCase("time too long", method, path, `{"meeting_date":"2021-02-02","meeting_time":"`+longName+`"}`),
		jsonCase("notes too long", method, path, `{"meeting_date":"2021-02-02","notes":"`+longText+`"}`),
	}
}

func questionBodyCases(method, path string) []hostileCase {
	return []hostileCase{
		jsonCase("body over 1 MiB", method, path, bigJSON),
		jsonCase("wrong JSON type", method, path, `{"question":5}`),
		jsonCase("question too long", method, path, `{"question":"`+longText+`"}`),
		jsonCase("answer notes too long", method, path, `{"question":"x","answer_notes":"`+longText+`"}`),
		jsonCase("control character in the question", method, path, `{"question":"a\u0000b"}`),
	}
}

func reorderCases(path, ownerField string) []hostileCase {
	method := http.MethodPut
	idsKey := map[string]string{"": "job_ids", "job_id": "stage_ids", "stage_id": "question_ids"}[ownerField]
	owner := ""
	if ownerField != "" {
		owner = `"` + ownerField + `":"` + "{" + strings.TrimSuffix(ownerField, "_id") + "}" + `",`
	}
	return []hostileCase{
		jsonCase("body over 1 MiB", method, path, bigJSON),
		jsonCase("wrong JSON type", method, path, `{`+owner+`"`+idsKey+`":"x"}`),
		jsonCase("empty list", method, path, `{`+owner+`"`+idsKey+`":[]}`),
		jsonCase("identifier with a space", method, path, `{`+owner+`"`+idsKey+`":["`+badIDBody+`"]}`),
		jsonCase("20001 identifiers", method, path, `{`+owner+`"`+idsKey+`":[`+strings.Repeat(`"a",`, 20000)+`"a"]}`),
	}
}

// uploadAttachmentCases are the hostile uploads of POST /api/attachments.
func uploadAttachmentCases() []hostileCase {
	path := "/api/attachments"
	good := map[string]string{"job_id": "{job}"}
	return []hostileCase{
		upload("program file", path, hostileUpload{fields: good, field: "file", filename: "setup.exe", content: "MZ"}),
		upload("script file", path, hostileUpload{fields: good, field: "file", filename: "run.PS1", content: "x"}),
		upload("file name over 255 bytes", path, hostileUpload{fields: good, field: "file", filename: longFile, content: "x"}),
		upload("job id with a space", path, hostileUpload{fields: map[string]string{"job_id": badIDBody}, field: "file", filename: "a.txt", content: "x"}),
		upload("stage id with a space", path, hostileUpload{fields: map[string]string{"job_id": "{job}", "stage_id": badIDBody}, field: "file", filename: "a.txt", content: "x"}),
		upload("no job id", path, hostileUpload{field: "file", filename: "a.txt", content: "x"}),
		upload("no file part", path, hostileUpload{fields: good, field: "other", filename: "a.txt", content: "x"}),
		{name: "not multipart", method: http.MethodPost, path: path, body: `{"job_id":"x"}`, want: http.StatusBadRequest},
	}
}

func uploadCVCases() []hostileCase {
	path := "/api/cv/versions"
	return []hostileCase{
		upload("text file", path, hostileUpload{field: "file", filename: "cv.txt", content: "x"}),
		upload("HTML file", path, hostileUpload{field: "file", filename: "cv.html", content: "<script>1</script>"}),
		upload("no extension", path, hostileUpload{field: "file", filename: "cv", content: "x"}),
		upload("file name over 255 bytes", path, hostileUpload{field: "file", filename: longPDF, content: "x"}),
		upload("empty file", path, hostileUpload{field: "file", filename: "cv.pdf", content: ""}),
		upload("no file part", path, hostileUpload{field: "other", filename: "cv.pdf", content: "x"}),
		{name: "not multipart", method: http.MethodPost, path: path, body: `{}`, want: http.StatusBadRequest},
	}
}

func uploadAvatarCases() []hostileCase {
	path := "/api/account/avatar"
	return []hostileCase{
		upload("not an image", path, hostileUpload{field: "file", filename: "me.png", content: "plain text"}),
		upload("HTML disguised as an image", path, hostileUpload{field: "file", filename: "me.png", content: "<script>alert(1)</script>"}),
		upload("file name over 255 bytes", path, hostileUpload{field: "file", filename: strings.Repeat("a", 300) + ".png", content: "x"}),
		upload("empty file", path, hostileUpload{field: "file", filename: "me.png", content: ""}),
		upload("no file part", path, hostileUpload{field: "other", filename: "me.png", content: "x"}),
		{name: "over 5 MiB", method: http.MethodPost, path: path, upload: &hostileUpload{field: "file", filename: "me.png",
			content: strings.Repeat("a", 5<<20+4096)}, want: http.StatusRequestEntityTooLarge},
		{name: "not multipart", method: http.MethodPost, path: path, body: `{}`, want: http.StatusBadRequest},
	}
}

func backupImportCases() []hostileCase {
	path := "/api/backup/import"
	return []hostileCase{
		{name: "not multipart", method: http.MethodPost, path: path, body: `{}`, want: http.StatusBadRequest},
		upload("not a backup", path, hostileUpload{field: "backup", filename: "x.wrbackup", content: "not a backup at all"}),
		upload("file name over 255 bytes", path, hostileUpload{field: "backup", filename: strings.Repeat("a", 300) + ".wrbackup", content: "x"}),
		upload("no backup part", path, hostileUpload{field: "other", filename: "x.wrbackup", content: "x"}),
	}
}

func logoCases() []hostileCase {
	return []hostileCase{
		{name: "company too long", method: http.MethodGet, path: "/api/company-logo?company=" + longQuery, want: http.StatusBadRequest},
		{name: "domain too long", method: http.MethodGet, path: "/api/company-logo?company=Acme&domain=" + longQuery, want: http.StatusBadRequest},
		{name: "control character in the company", method: http.MethodGet, path: "/api/company-logo?company=a%00b", want: http.StatusBadRequest},
		{name: "path traversal in the domain", method: http.MethodGet, path: "/api/company-logo?company=Acme&domain=..%2F..%2Fetc%2Fpasswd", want: http.StatusNotFound},
		{name: "javascript domain", method: http.MethodGet, path: "/api/company-logo?company=Acme&domain=javascript:alert(1)", want: http.StatusNotFound},
	}
}

func googleCases() map[string][]hostileCase {
	return map[string][]hostileCase{
		"GET /api/google/callback": {
			{name: "state over 2 KiB", method: http.MethodGet, path: "/api/google/callback?state=" + strings.Repeat("s", 2049), want: http.StatusFound, location: "google=error"},
			{name: "code over 2 KiB", method: http.MethodGet, path: "/api/google/callback?state=x&code=" + strings.Repeat("c", 2049), want: http.StatusFound, location: "google=error"},
		},
		"GET /api/google/folders": {
			{name: "query too long", method: http.MethodGet, path: "/api/google/folders?q=" + longQuery, want: http.StatusBadRequest},
			{name: "control character in the query", method: http.MethodGet, path: "/api/google/folders?q=a%00b", want: http.StatusBadRequest},
		},
		"PUT /api/google/folder": {
			jsonCase("body over the 16 KiB cap", http.MethodPut, "/api/google/folder", smallBig),
			jsonCase("wrong JSON type", http.MethodPut, "/api/google/folder", `{"folder_id":5}`),
			jsonCase("folder id with a slash", http.MethodPut, "/api/google/folder", `{"folder_id":"a/b","folder_name":"x"}`),
			jsonCase("folder name too long", http.MethodPut, "/api/google/folder", `{"folder_id":"abc","folder_name":"`+longName+`"}`),
		},
		"PUT /api/google/backup-schedule": {
			jsonCase("body over the 4 KiB cap", http.MethodPut, "/api/google/backup-schedule", smallBig),
			jsonCase("wrong JSON type", http.MethodPut, "/api/google/backup-schedule", `{"frequency":5}`),
			jsonCase("unknown frequency", http.MethodPut, "/api/google/backup-schedule", `{"frequency":"hourly"}`),
		},
		"POST /api/test/session": {
			jsonCase("email too long", http.MethodPost, "/api/test/session", `{"email":"`+longQuery+`"}`),
			jsonCase("wrong JSON type", http.MethodPost, "/api/test/session", `{"email":5}`),
		},
	}
}
