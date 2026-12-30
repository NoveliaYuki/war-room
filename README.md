# War Room

War Room is a self-hosted app for tracking interview and candidate-selection processes, gated by mandatory Google Sign-In. Run it with Docker on infrastructure you control; it keeps roles, stages, interview questions, meetings, notes, and related files together in one browser-based app. Only Google accounts you explicitly allow may sign in, and each account's data is kept separate from every other account's.

## Quick start

Requirements: Git and Docker with the Compose plugin. Project packages and development tools are installed in Docker images; no host Node.js or npm is required.

```sh
git clone https://github.com/NoveliaYuki/war-room.git war-room
cd war-room
cp .env.example .env
docker compose up --build -d
```

Before signing in, edit `.env`: list the Google accounts allowed to sign in in `AUTH_ALLOWED_EMAILS`, set the Google OAuth client values and two encryption keys (see the comments in `.env.example`), and set `SESSION_COOKIE_SECURE=false` when testing over plain `http://localhost`. With these left empty every sign-in is rejected. Restart with `docker compose up -d` after changing `.env`.

Compose starts the app and isolated test services by default. The Playwright runner waits until its test backend and frontend are healthy, then runs the full suite. The test backend uses temporary storage and no host ports, so tests cannot read or alter the app's persistent database. Follow progress with `docker compose logs --tail=100 test`. Open <http://localhost:3000> when the app services report `healthy` in `docker compose ps`; the API is at <http://localhost:4040>.

Stop the app while keeping its database and uploads:

```sh
docker compose down
```

`docker compose down --volumes` permanently deletes the app's local database, snapshots, and uploads.

## Features

- Searchable selection-process board with status filters.
- Interview stages, questions, interviewers, meetings, and schedule view.
- Notes, salary details, company information, and attachments.
- English, Spanish, and Catalan interface. War Room follows the browser's language until you pick one in the account menu or on the sign-in screen; switching is instant and never changes stored data. Messages live in `frontend/public/js/locales/`, and every locale must define the same keys.
- **Data & Backups** has one Export and one Import. Export downloads the format you choose: a spreadsheet (`.xlsx`) to read and edit anywhere, or a portable encrypted `.wrbackup` backup that includes uploaded files. Import takes either file and recognizes which it is.
- Spreadsheet export: choosing Spreadsheet under Export downloads every process on the board as an Excel workbook (`war-room-board-YYYY-MM-DD.xlsx`) for Excel, Google Sheets, Numbers, or LibreOffice, also in the browser demo. The Board sheet groups its numbered columns under Job specification, Process, Application, and Recruiter; the Interview questions sheet lists every question with its stage and answer notes. Hidden ID columns let an edited copy be imported again. The file is built in the browser, uses the selected language for headers and statuses, and is not encrypted.
- Spreadsheet import: edit that workbook in a spreadsheet app, or save its Board sheet as CSV, and choose it under Import, also in the browser demo. War Room shows every change before saving and saves only the cells you edited, matching rows by their hidden Process ID and Question ID, so an unedited file changes nothing in any language. A row without a Process ID is added as a new process, a row without a Question ID as a new question in the stage named by its Stage ID, and nothing missing from the file is deleted. Current stage, the added and changed dates, and the CV file name are read-only; cells War Room cannot read, such as an unknown technology or a date that is not YYYY-MM-DD, are skipped and listed in the preview. The Description cell is plain text, so editing it replaces a Markdown overview's formatting; the preview warns when that happens.
- Mandatory Google Sign-In limited to an allowlist of accounts, with per-account data and an optional custom profile photo (PNG or JPEG up to 5 MiB) shown in the account menu.
- Google Drive backup: signing in grants Drive access. Choose a Drive folder with Google Picker in **Data & Backups**, and War Room uploads a uniquely named encrypted backup when a job card is created or its status changes. In the same Google Drive section, after the folder and Back up now, **Automatic backups** lets you choose Off, Every day, or Every week on a chosen day, at a time of day in your browser's time zone; the panel describes the schedule in a sentence, shows the next backup, and reports the last automatic backup's result, including when Google access has expired and you need to sign in again. Data & Backups also shows the selected destination and lets you change it before starting an upload. Drive requires Google OAuth credentials and `GOOGLE_BACKUP_ENCRYPTION_KEY`, plus optional Picker settings in `.env` (see `.env.example`). Portable encrypted export and import require only `GOOGLE_BACKUP_ENCRYPTION_KEY`. Keep the encryption key in a password manager or another safe place; without the same key, backups cannot be restored. War Room decrypts encrypted backups during import. Plain ZIP imports are rejected.
- SQLite storage, schema migrations, and a recovery snapshot in a Docker volume.

## Agent access (API tokens and MCP)

The backend exposes a [Model Context Protocol](https://modelcontextprotocol.io) server at `/api/mcp` so an agent can read and edit your jobs, stages, interview questions, search periods, technologies, and CV versions without a browser. It authenticates with a personal API token tied to your account. The account must be on the allowlist and must have signed in with Google at least once.

Create a token from the running backend. Only the token goes to stdout, so redirect it to a private file:

```sh
docker compose exec -T backend /server api-token create --email you@example.com --name my-agent --days 90 > war-room-token
chmod 600 war-room-token
```

Tokens last 1 to 365 days (default 90). List them with `api-token list --email ...` and revoke one with `api-token revoke --email ... --id ID`. Revoking Google access in the app also deletes every API token for that account. Only a hash of each token is stored, and tokens are never included in backups.

Register the server with Claude Code in local scope so the token stays out of the repository:

```sh
claude mcp add --transport http --scope local war-room http://localhost:3000/api/mcp --header "Authorization: Bearer $(cat war-room-token)"
```

Never put a token in a checked-in `.mcp.json`. Any request carrying an `Authorization` header is authenticated by that token alone; the session cookie is not used as a fallback.

The server offers these tools, each acting only on the token owner's records:

- Jobs: `list_jobs`, `count_jobs`, `get_job`, `create_job`, `update_job`, and `set_job_cv_version`.
- Stages and meetings: `create_stage`, `update_stage` (also schedules a meeting or marks the current stage), `reorder_stages`, and `list_meetings`.
- Interview questions: `create_question`, `update_question`, and `reorder_questions`.
- Search periods: `list_search_periods`, `create_search_period`, and `update_search_period`.
- Technologies and CVs: `list_technologies`, `create_technology`, `update_technology`, and `list_cv_versions`.

Every tool checks its input with the same rules as the API (see [Input limits](#input-limits)); a refused value comes back as an error that names the field, and the server instructions an agent reads state the limits. Deleting records, uploading files, Google Drive setup, backups, and arranging the board stay in the browser. `TestEveryAPIRouteIsCoveredOrExplained` fails when an API route has neither a tool nor a recorded reason, and a deferral such as "not available to agents yet" does not count as a reason.

## Input limits

The API and the MCP tools refuse oversized or malformed input with a `400` (or `413` for a body that is too large) and store nothing. The numbers live in one place, the constants at the top of [`backend/pkg/service/validate.go`](backend/pkg/service/validate.go); the form limits in `frontend/public/js/utils/inputLimits.js` repeat them and a test keeps the two equal.

| Input                                                                         | Limit                                                                               |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Names, titles, agencies, contacts, expected salary, meeting time              | 200 characters                                                                      |
| Descriptions, overviews, notes, question text and answers                     | 100000 characters                                                                   |
| Links (`job_post_url`, `application_url`, `meeting_url`)                      | `http` or `https` (or no scheme), 2048 characters                                   |
| `company_domain`                                                              | A plain hostname, 253 characters                                                    |
| Record identifiers                                                            | 1 to 128 printable ASCII characters, no spaces or slashes                           |
| Technology name and aliases, search period name                               | 80 characters (at most 20 aliases), 100 characters                                  |
| Interviewers, technologies on a process, identifiers in a reorder request     | 50, 200, 20000                                                                      |
| Salary bounds                                                                 | 0 to 1000000000000                                                                  |
| Job list `status` and `search`, logo `company` and `domain`, Drive folder `q` | A known status or `all`; 200 characters                                             |
| File names                                                                    | 255 bytes, no control characters                                                    |
| CV upload                                                                     | `.pdf`, 50 MiB                                                                      |
| Attachment                                                                    | Any type except programs and scripts (`.exe`, `.sh`, `.ps1`, ...), 50 MiB           |
| Profile photo                                                                 | PNG or JPEG by content, 5 MiB                                                       |
| JSON request body                                                             | 1 MiB (16 KiB for technologies and the Drive folder, 4 KiB for the backup schedule) |
| Request headers                                                               | 64 KiB (`MaxHeaderBytes`)                                                           |

Text may contain tabs and line breaks but no other control characters. Backups restore as they were saved: the limits apply when a record is created or edited, not when an archive is restored. `backend/tests/integration/hostile_input_test.go` sends hostile input to every route and every MCP tool, and fails when a new route or tool has neither a case nor a recorded reason.

## Static browser demo

The repository also includes a frontend-only demo with fictional sample processes. It uses the same UI as the self-hosted app, stores records in the current browser's local storage and uploaded files in IndexedDB, and does not include or require the Go API. See [`frontend/demo/README.md`](frontend/demo/README.md) for details.

Build the static demo from `frontend/` with `npm run build:demo`. The generated site is written to `frontend/dist-demo` and can be hosted by any static-site host; it does not deploy the backend.

The privacy policy is `frontend/privacy.html`. Both the app and the demo serve it at `/privacy.html`, and it is the page to enter as the privacy policy link in Google Auth Platform → Branding. Update it whenever War Room starts collecting, storing, or sending data differently.

## Architecture

- `frontend/` — static HTML, CSS, and JavaScript served by Nginx.
- `backend/` — Go HTTP API, SQLite migrations, repositories, and services.
- `backend/pkg/mcp/` — the Model Context Protocol server served at `/api/mcp`, with its tests.
- `backend/tests/unit/` and `backend/tests/integration/` — backend unit and API integration tests.
- `frontend/tests/unit/` — frontend unit tests.
- `e2e/tests/` — Go Playwright browser tests.
- `docs/database.md` — schema, constraints, migrations, and persistence review.

The production backend is built in a Go builder stage and runs as a non-root user in `scratch`. The frontend build validates assets before copying them into an Nginx runtime image. The Playwright runner starts only after its isolated test backend and test frontend pass their 5-second health checks. Its test backend uses a temporary filesystem; application data remains in the separate `warroom-data` volume.

## Configuration and data

Copy `.env.example` to `.env`. Compose uses these local settings:

| Variable                                                                                 | Default            | Purpose                                                                                                     |
| ---------------------------------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------- |
| `APP_BIND_ADDRESS`                                                                       | `127.0.0.1`        | Host interface for published ports                                                                          |
| `FRONTEND_HOST_PORT`                                                                     | `3000`             | Web app host port                                                                                           |
| `BACKEND_HOST_PORT`                                                                      | `4040`             | API host port                                                                                               |
| `BACKEND_HOST`                                                                           | `0.0.0.0`          | API listen address inside its container                                                                     |
| `CORS_ALLOWED_ORIGINS`                                                                   | localhost origins  | Browser origins allowed by the API                                                                          |
| `LOGO_LOOKUP_ENABLED`                                                                    | `false`            | Allow remote company-favicon lookups                                                                        |
| `JOB_IMPORT_ENABLED`                                                                     | `true`             | Allow importing job postings from a link                                                                    |
| `BACKUP_SCHEDULER_ENABLED`                                                               | `true`             | Run each account's automatic Drive backups on the schedule it chose; the isolated test backend sets `false` |
| `QUIET_HOURS_ENABLED`                                                                    | `false`            | Hold the inactive-job sweep, its Drive backup, and scheduled Drive backups during the quiet window          |
| `QUIET_HOURS_START`, `QUIET_HOURS_END`                                                   | empty              | Daily quiet window bounds (`HH:MM`, 24-hour, start inclusive, end exclusive; same-day or overnight)         |
| `QUIET_HOURS_TIME_ZONE`                                                                  | `UTC`              | IANA time zone for the quiet window (e.g. `Europe/Madrid`)                                                  |
| `LOG_LEVEL`                                                                              | `info`             | Backend log verbosity: `debug`, `info`, `warn`, or `error`                                                  |
| `LOG_FORMAT`                                                                             | `json`             | Backend log format: `json` or `text`                                                                        |
| `LOG_MAX_SIZE`, `LOG_MAX_FILES`                                                          | `10m`, `5`         | Docker log rotation for the app containers                                                                  |
| `AUTH_ALLOWED_EMAILS`                                                                    | empty              | Comma-separated Google accounts allowed to sign in                                                          |
| `AUTH_TOKEN_ENCRYPTION_KEY`                                                              | empty              | Encrypts stored Google tokens at rest                                                                       |
| `SESSION_COOKIE_SECURE`                                                                  | `true`             | Send the session cookie over HTTPS only                                                                     |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `GOOGLE_FRONTEND_URL` | see `.env.example` | Google OAuth client                                                                                         |
| `GOOGLE_BACKUP_ENCRYPTION_KEY`                                                           | empty              | Encrypts portable and Drive backups                                                                         |
| `GOOGLE_PICKER_API_KEY`, `GOOGLE_CLOUD_PROJECT_NUMBER`                                   | empty              | Optional Drive folder Picker settings                                                                       |

Compose uses the bind address and host ports for published-port mappings. It passes backend and test settings into the appropriate containers. A fresh `warroom-data` volume starts with an empty database. The backend stores its SQLite database, generated backup, company logos, profile photos, CVs, and attachments in that local Docker volume. Workspace `data/` and `backend/data/` folders are ignored by Git and excluded from Docker build contexts; they are for local state only. Protect the volume and backups as private data.

In **Data & Backups**, choose Encrypted backup under Export to download a `.wrbackup` file, then choose that file under Import on another machine. Import recognizes a backup by its extension or its first bytes, asks you to confirm, decrypts it, and replaces all processes and uploaded files currently stored in that War Room. The encrypted payload contains the versioned backup archive and uploaded files. Set the same `GOOGLE_BACKUP_ENCRYPTION_KEY` on each installation that needs to export or import backups; keep the key in a password manager. Plain `.zip` imports are not supported. Backups are encrypted in authenticated chunks and streamed through temporary files, so memory stays flat even for large archives.

## Development and tests

Use Docker for formatting, linting, and tests. Do not install project dependencies or tools on the host. Plain `docker compose up --build -d` starts the app and runs Playwright in an isolated test stack. For a synchronous pre-commit result, use the test-only Compose project below. The pre-commit requirements are in [.agents/skills/pre-commit/SKILL.md](.agents/skills/pre-commit/SKILL.md).

```sh
docker compose --project-name war-room-precommit up --build --abort-on-container-exit --exit-code-from test test
docker compose --project-name war-room-precommit down
```

Run the cleanup command even when a check fails. The test-only project has temporary data and does not use the app's published ports or persistent database.

The full test workflow checks the single version source, formatting, Go and JavaScript quality rules, backend unit coverage (95% minimum), frontend unit coverage (95% statements, lines, and functions; 90% branches), backend integration tests, and Go Playwright tests. Playwright runs in Docker. Use `git diff --check` before submitting changes.

## Contributing

Use focused changes, add tests and documentation when behavior changes, and include versioned migrations with database changes. Before opening a pull request, run the test-only Compose command above; never include private candidate data, generated databases, backups, or attachments.

## Security and privacy

Access is gated by mandatory Google Sign-In: only accounts listed in `AUTH_ALLOWED_EMAILS` can ever hold a session, and signing in also grants Drive backup access (one combined OAuth consent — there is no separate "connect Drive" step). “Self-hosted” means you run and manage it on infrastructure you control. Deploying beyond your own machine requires serving the app over HTTPS (the session cookie requires it), keeping `AUTH_ALLOWED_EMAILS`, `AUTH_TOKEN_ENCRYPTION_KEY`, and `GOOGLE_BACKUP_ENCRYPTION_KEY` set to real values, and leaving `SESSION_COOKIE_SECURE` at its default `true`. CORS is not access control on its own; it works alongside the session cookie, not instead of it. Remote logo lookup is disabled by default; if enabled, the backend sends the inferred company domain to Google's favicon service. Avoid enabling it when company-search privacy matters.

To report a vulnerability, contact the maintainers privately through the hosting platform's security feature when available. Do not include candidate data, credentials, attachments, or unredacted logs in public issues.

### Security scanning

- **Pre-commit secret check (Gitleaks):** Run `npm run hooks:install` once per clone to point Git at `scripts/githooks`. On each commit, `scripts/githooks/pre-commit` scans staged changes with `gitleaks git --config security/gitleaks.toml --staged --redact --verbose --no-banner`, using `security/gitleaks.toml` (which only allowlists synthetic AES test keys in `backend/*_test.go`). Install the CLI locally with `brew install gitleaks` or from the Gitleaks releases page.
- **Pull request checks (`.github/workflows/security.yml`):** Runs the Gitleaks CLI binary on commit history, Trivy blocking on fixable `HIGH` and `CRITICAL` findings (plus `HIGH` and `CRITICAL` Dockerfile/Compose misconfigurations) across dependencies, configuration, and built `backend`/`frontend` images, and Opengrep with pinned `opengrep/opengrep-rules` blocking on `ERROR`-level Go/JS/TS findings.
- **Weekly scan (`.github/workflows/security-weekly.yml`):** Runs a full Trivy scan (including `MEDIUM` and unfixed findings) and a passive OWASP ZAP baseline scan against a local Compose stack started inside the runner, using `security/zap-baseline.conf` to downgrade noisy local-HTTP and informational rules. Reports are uploaded as workflow artifacts, and at most one open issue labeled `security-weekly` tracks changes.

## Troubleshooting

- If Docker cannot connect, start Docker Desktop or run `colima start` on macOS.
- If a service is unhealthy, inspect `docker compose ps` and `docker compose logs --tail=200 backend frontend`.
- When the app shows an error, find its full cause with `docker compose logs backend | grep <request_id>`. The ID is in the error response body and the `X-Request-ID` header. Failed Google Drive calls log Google's `google_reason` and an operator `hint`; audit events carry `"audit":true`.
- If ports 3000 or 4040 are busy, stop the process using them and rerun `docker compose up --build -d`.

## Versioning

`VERSION` is the only application release version source for the frontend and backend together. Do not add or maintain separate app versions in package metadata or image labels. Later releases require the exact next semantic-version bump. The test container validates `VERSION` by default; release authors can optionally pass `BASE_VERSION` and `VERSION_BUMP` (defaults to `patch`) to validate the bump. These settings are not needed to run or deploy the app.

## License

This project is licensed under the GNU Affero General Public License v3.0 (AGPL-3.0). See the repository's `LICENSE` file for the full terms.
