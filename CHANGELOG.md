Version 0.1.3 — 2026-12-30

# Highlights
- Add optional quiet hours so timed inactive-job sweeps and scheduled Google Drive backups run only inside the allowed daytime window.

# What changed
- Add `QUIET_HOURS_ENABLED`, `QUIET_HOURS_START`, `QUIET_HOURS_END`, and `QUIET_HOURS_TIME_ZONE` settings (disabled by default) supporting same-day and overnight `HH:MM` windows in any IANA time zone.
- Gate the inactive-job sweep (and the Drive backup it triggers) and scheduled Drive backups during quiet hours, including on startup after a night-time restart.
- Run the inactive-job sweep hourly when quiet hours are enabled and at most once per local calendar day so missed work catches up at the first allowed check without drifting on daylight-saving transitions.
- Leave due backup schedules unclaimed during quiet hours so they execute on the first check inside the allowed window.

# References
- (pending PR) / noissue

Version 0.1.2 — 2026-12-21

# Highlights
- Remove code, styles and files that nothing in the app uses. The app looks and behaves the same.

# What changed
- Remove the `cancelPendingFlipClose` helper, which did nothing, and its calls and test mocks.
- Remove the unused `--text-inverse` and `--text-on-accent` color variables.
- Remove the unused styles for the work arrangement select and the recruiter badge.
- Remove the unused `dollar`, `award` and `helpCircle` icons.
- Remove the unused Factorial demo logo.

# References
- [#15](https://github.com/NoveliaYuki/war-room/pull/15) / noissue

Version 0.1.1 — 2026-12-17

# Highlights
- The API and the MCP tools now refuse oversized or malformed input, and store nothing, instead of saving it.
- Links must be `http` or `https` addresses, and a company domain must be a plain hostname.

# What changed
- Limit one-line text to 200 characters and descriptions, overviews and notes to 100000, for jobs, stages, interview questions, search periods and technologies. Text with control characters other than tab and line breaks is refused.
- Refuse links that use another scheme, such as `javascript:`, `data:` or `file:`, and links longer than 2048 characters.
- Refuse record identifiers that are longer than 128 characters or hold a space, control character, slash or non-ASCII character, and reorder requests with more than 20000 identifiers.
- Refuse an unknown job `status` and a `search`, logo `company` or `domain`, or Drive folder `q` longer than 200 characters.
- Accept only `.pdf` files as CV versions and refuse program and script files (such as `.exe` and `.sh`) as attachments. File names are limited to 255 bytes without control characters, for CVs, attachments, the profile photo and backups.
- Cap the body of `PUT /api/jobs/{id}/cv-version` at 1 MiB, like every other JSON route, and cap request headers at 64 KiB.
- Count technology and search period names in characters instead of bytes, so accented names have the full length.
- Add `maxlength` to the forms and inline editors so the interface stops typing at the same limits, and show the refusals in English, Spanish and Catalan.
- Clean the text, links and domain read from a job posting link, so the imported draft always fits the limits and can be saved.
- Backups restore as they were saved; the limits apply when a record is created or edited.
- Test every API route and every MCP tool with hostile input, and fail when a new one has no case.

# References
- [#12](https://github.com/NoveliaYuki/war-room/pull/12) / noissue

Version 0.1.0 — 2026-11-18 · Release: [v0.1.0](https://github.com/NoveliaYuki/war-room/releases/tag/v0.1.0)

# Highlights
- Edit your board in Excel or Sheets and import it back. You review every change before anything is saved.
- One Data & Backups dialog: pick a spreadsheet or an encrypted backup to export, and import either file.
- Back up to Google Drive automatically, every day or every week.

# What changed
- Import accepts `.xlsx`, `.csv` and `.wrbackup` files and detects which one you chose, signed in or in the demo.
- Only cells you edited are saved. Rows without a Process ID become new processes, and nothing is ever deleted.
- Export and Import each have a single section; Google Drive backup, its schedule and Revoke are grouped in one place.
- Automatic backups show when the next one runs and how the last one went, including when you need to sign in again.
- The Board sheet has a hidden Process ID column so edited rows match their process.
- Add `GET` and `PUT /api/google/backup-schedule`, a `backup_schedules` table (migration 25) and the `BACKUP_SCHEDULER_ENABLED` setting (default `true`).

# References
- [#2](https://github.com/NoveliaYuki/war-room/pull/2) / noissue

Version 0.0.1 — 2026-11-16 · Issues: none · Release: [v0.0.1](https://github.com/NoveliaYuki/war-room/releases/tag/v0.0.1)

# Highlights
- Track interview processes on a searchable board with stages, interview questions, interviewers, meetings, a schedule view, notes, salary details, and attachments.
- Mandatory Google Sign-In limited to `AUTH_ALLOWED_EMAILS`, with all data scoped to the signed-in account, a custom profile photo, and a privacy policy at `/privacy.html`.
- Automatic Google Drive backup and portable encrypted `.wrbackup` export and restore, streamed in constant memory.
- Export the board and its interview questions as an Excel workbook (`.xlsx`) with grouped column headers, signed in and in the browser demo.
- Start a new process from a job posting link; War Room prefills the form for review and suggests Tech Stack entries.
- Let an agent read and edit your data through a Model Context Protocol (MCP) server at `/api/mcp`, authenticated by personal API tokens.
- The interface speaks English, Spanish, and Catalan, and follows the browser's preferred language until one is chosen.
- Static browser demo (`?demo`) that deploys to Cloudflare Pages from `frontend/dist-demo`.

# What changed
- Add SQLite storage with versioned migrations (schema v24), running as a non-root Go service behind Nginx in Docker Compose.
- Add Google Sign-In that rejects unlisted or unverified accounts, stores sessions as hashes in `HttpOnly`, `SameSite=Lax` cookies, encrypts Drive tokens at rest, blocks cross-site state-changing requests, and purges expired sessions.
- Encrypt backups in authenticated chunks and reject truncated or modified files before using any data; concurrent transfers are capped at two.
- Add reusable CV versions, a technology library with aliases, and search periods.
- Click a scheduled interview to open its process on that stage, and open on-site interview locations with Open in Maps.
- Fit company logos to their avatar: solid logos fill it, and transparent logos and wordmarks are trimmed and stay inside it.
- Drag cards and interview questions to reorder them, including on phones and iOS browsers, scrolling the board while a dragged card nears the screen edge.
- Import job postings from links (`JOB_IMPORT_ENABLED`), extracting structured posting data and suggesting technologies from the catalog.
- Write structured JSON logs (`LOG_LEVEL`, `LOG_FORMAT`, `LOG_MAX_SIZE`, `LOG_MAX_FILES`) with audit events for sign-in, sign-out, Google access, and Drive backups, never logging tokens, secrets, or query strings; clients get a generic message and a `request_id`.
- Add personal API tokens (`/server api-token create|list|revoke`). Only a SHA-256 hash is stored, tokens last 1 to 365 days, and they are never included in backups.
- Add MCP tools for every API route except deleting records, uploading files, Google Drive and backup setup, and arranging the board, each scoped to the token's owner. A backend test fails when an API route has neither a tool nor a recorded reason.
- Translate every interface string, server message, default stage title, and the demo's sample data into English, Spanish, and Catalan, translating stored values only for display. Format dates, numbers, and file sizes for the selected language.
- The Excel workbook has a Board sheet with numbered group headers (Job specification, Process, Application, Recruiter) that separate the company's published salary range from your expected salary, and an Interview questions sheet. Text is stored so formula-like values never run, and the Markdown overview is exported as plain text.
- Publish a privacy policy in every supported language, linked from the sign-in screen and the account menu.
- Gate changes in CI with lint, complexity, coverage, integration, Playwright (including every screen in every language), vulnerability, secret, and Semgrep checks.

# References
- Initial release; no pull requests.
