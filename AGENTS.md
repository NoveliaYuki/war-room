# Agent instructions

## Project at a glance

War Room is a multi-user interview-process tracker gated by mandatory Google Sign-In. `frontend/` contains static HTML, CSS, and JavaScript served by Nginx; `backend/` is a Go API backed by SQLite. Docker Compose starts the app and an isolated Playwright test stack. Only Google accounts listed in `AUTH_ALLOWED_EMAILS` may sign in; signing in also grants Drive backup access, since identity and Drive are the same OAuth consent. Every job, technology, CV version, and search period is scoped to its signed-in owner.

## Start and verify

Run these from the repository root. Docker builds the app and test images, installs all project tools in those images, starts the isolated Playwright stack after its services are healthy, and leaves the app available.

```sh
cp .env.example .env
docker compose up --build -d
```

Open <http://localhost:3000>. Check app health with `docker compose ps`; view browser-test output with `docker compose logs --tail=100 test`. The test backend uses temporary storage and never reads or changes the app database. Stop containers with `docker compose down`; this preserves app data. **Do not run `docker compose down --volumes` unless the user explicitly asks to delete the local database and uploads.**

After every app-affecting change, rebuild and recreate the app containers so the running app uses the current files. Run `docker compose --project-name war-room up --build --force-recreate -d frontend backend` (include any other affected app service), then wait for `docker compose --project-name war-room ps` to report healthy services. Keep the same project name, port overrides, and CORS settings used by the active local stack. A worktree has no `.env`; when rebuilding the shared stack from one, pass the main checkout's file with `--env-file`, or the backend starts without its allowlist and keys. The standard local stack serves the app at `http://localhost:3000`.

```sh
docker compose --project-name war-room up --build --force-recreate -d frontend backend
```

After each reload for an app-affecting change, open both `http://localhost:3000` and `http://localhost:3000/?demo` in Google Chrome. Confirm the change appears and behaves correctly in both modes. Inspect the affected UI at relevant desktop and narrow viewport sizes, checking spacing, alignment, wrapping, and overlap. Repeat the check in every supported language (`LANGUAGES` in `frontend/public/js/i18n.js`: currently English, Spanish, and Catalan), switching language from the account menu: no text may appear in another language, including validation bubbles and error toasts, and longer translations must not wrap awkwardly, clip, or overflow. Do not hand off the change until both views have been checked; report any view that could not be verified. PRs limited to documentation or agent skills can skip reload and browser checks.

## Agent access

Agents edit a user's data through the MCP server at `http://localhost:3000/api/mcp`, authenticated by a personal API token (see the README's Agent access section). Create tokens with `docker compose --project-name war-room exec -T backend /server api-token create --email <email> --name <name> > <file>`, redirecting stdout to a `0600` file so the token never appears in a transcript or log. Register the server only with `claude mcp add --scope local`; never write a token to a checked-in file. Look up existing records with `list_jobs` or `get_job` before proposing a new one, and use `update_job` or `update_stage` with only the fields that change. Check or change live data through these tools or the token-authenticated API, not by reading the database inside a container.

The MCP server lives in `backend/pkg/mcp/` with its unit tests; `backend/tests/integration/mcp_test.go` covers token authentication through the production middleware chain. Add a tool there, with unit and integration tests, rather than in `pkg/handlers`.

Every tool's input goes through the service layer's validation (`backend/pkg/service/validate.go`, listed in the README's Input limits section), so a limit changed there must also be changed in the tool instructions in `mcp.go` (built from the same constants), the form limits in `frontend/public/js/utils/inputLimits.js`, and the README table. `backend/tests/integration/hostile_input_test.go` fails when an API route or an MCP tool has neither a hostile-input case nor a recorded reason.

Keep the MCP server current with the backend. Whenever a change adds, removes, or changes an API route, model field, validation rule, or behavior agents depend on, update the MCP tools, their descriptions and instructions, their tests, and the README's Agent access section in the same PR. `TestEveryAPIRouteIsCoveredOrExplained` fails until every API route has an MCP tool or a recorded reason in `routesWithoutTools`.

## Mobile browser setup

Use `config/Brewfile` to manage host-side browser and mobile tooling with Homebrew. On a fresh Mac, trust the optional Wix simulator utility with `brew trust --formula wix/brew/applesimutils`, then run `brew bundle --file=config/Brewfile`. Install the Appium extensions once with `appium driver install uiautomator2` and `appium driver install xcuitest`. Start Appium with `./scripts/start-appium.sh`; it supplies the Brew Android SDK and OpenJDK paths, selects `/Applications/Xcode.app/Contents/Developer` for that process when present, and keeps the server bound to loopback. Check Android setup with the Brew SDK and Java paths exported and iOS setup with `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer appium driver doctor xcuitest`.

### Android emulator

Start the configured AVD and confirm it is online:

```sh
export ANDROID_HOME="$(brew --prefix)/share/android-commandlinetools"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
emulator -avd warroom-firefox-android
adb wait-for-device
adb shell getprop sys.boot_completed
```

The last command should print `1`. Confirm the installed browsers with `adb shell pm list packages | grep -E 'firefox|chrome'`. Open the app in Firefox or Chrome with `adb shell am start -a android.intent.action.VIEW -d 'http://10.0.2.2:3000' -p org.mozilla.firefox` or substitute `com.android.chrome`; Android emulators reach the host app through `10.0.2.2`. Use `http://10.0.2.2:3000/?demo` for demo mode. If the browser package is absent, install that browser in the AVD before claiming coverage.

### iOS Simulator

Do not change the machine-wide active developer directory when a per-command override works. On this setup Xcode 27 is at `/Applications/Xcode.app`, while `xcode-select` may still point to Command Line Tools. Set `DEVELOPER_DIR` on Xcode commands:

```sh
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
xcrun simctl list devices available
```

If no usable iPhone is booted, choose an available iPhone UDID from that list and run `xcrun simctl boot <UDID>` followed by `xcrun simctl bootstatus <UDID> -b`. Xcode 27 may manage simulator devices through DeviceHub and may not include the older `Simulator.app`; use `simctl` and the installed runtime rather than assuming `open -a Simulator` exists. Open Safari with `xcrun simctl launch booted com.apple.mobilesafari`, then navigate to `http://localhost:3000` and `http://localhost:3000/?demo` in the simulator. If Firefox for iOS or another browser build is installed, launch its installed bundle identifier (inspect with `xcrun simctl listapps booted`).

Test Firefox, Google Chrome, and Chromium as separate browsers wherever builds are available. Safari is also required on iOS. On Android, check installed browser packages and test Chromium separately if a Chromium app is installed; do not count Google Chrome as Chromium coverage. On iOS, the installed Chromium source build is unbranded and uses WebKit; test it as Chromium, never as Google Chrome. The App Store version of branded Google Chrome is an iPhone/iPad app, and this Xcode simulator does not include the App Store or a Chrome simulator build. Do not ask the user to connect an iPhone when they have said they do not own one. Mark branded iOS Chrome unavailable in the simulator, continue with iOS Firefox, Chromium, and Safari, and report the limitation without claiming Chrome coverage. Do not spend time trying to install the App Store app into the simulator. Verify the engine for the exact browser build and platform and record browser version/build and engine; do not infer it from the browser name or OS.

Do not sign into an Apple account or the App Store on the Mac or simulator on the user's behalf. A simulator screenshot can help inspect layout, but it does not prove touch behavior. Use Appium XCUITest native touch actions or direct simulator operation. Do not request or grant Screen & System Audio Recording permission; it is not needed for Appium touch actions.

After Xcode's local license has been accepted by the user and an iOS runtime is installed, the Appium launcher detects Xcode at the default path. Set `DEVELOPER_DIR` explicitly to override that path:

```sh
DEVELOPER_DIR=/path/to/Xcode.app/Contents/Developer ./scripts/start-appium.sh
```

Use Appium's XCUITest driver against the booted iPhone simulator for native touch input; use UiAutomator2 against the Android AVD. Keep the Appium server on its loopback binding. A simulator screenshot can help inspect layout, but it does not prove touch behavior; verify gestures using native touch actions or by physically operating the simulator UI.

### Mobile UI behavior check

Check both `/` and `/?demo` at phone-sized viewports in Firefox, Google Chrome, and Chromium as separate browsers on Android; if no separate Chromium build is available for the AVD, report that exact limitation and do not count Chrome as Chromium. On iOS test Firefox, Chromium, Safari, and Google Chrome only when an official simulator build is available. Confirm readable text and labels, no clipped or overlapping controls, appropriate one-column card layout, and scrolling in both directions. Exercise actual touch interactions: hold and drag a job card upward and downward to reorder it, use the interview question's drag handle to reorder questions, verify ordinary page/list scrolling still works when not dragging, and tap the detail status label through Ongoing → Rejected → Approved → Waiting → Ongoing. Check that dragging a card suppresses page scrolling for the duration of the drag and releases scrolling afterward. Record results per browser and OS, including version/build and engine; report each unavailable browser with the exact limitation and continue the available matrix. Never count Chrome as separate Chromium coverage or an unbranded Chromium build as Google Chrome. Do not infer results from a different browser, OS, or desktop viewport.

## Required practices

- Use project Docker containers for development, formatting, linting, and tests. The default `docker compose up` starts an isolated test backend, test frontend, and Go Playwright runner; the runner waits for both test services to become healthy. The quick check includes `npm run lint:types` (`tsc` with `checkJs` for the frontend), and the Docker image runs the same lint. The quick check also checks formatting for every language in the repository: `npm run lint:format` (`gofmt`), `npm run lint:backend` (the `gofmt` and `goimports` formatters of `golangci-lint`, set in `backend/.golangci.yml`), and `npm run lint:prettier` (Prettier 3 for JavaScript, CSS, HTML, JSON, YAML, and Markdown, set in `config/prettierrc.json` and `config/prettierignore`), and the Docker image runs the same checks. Run `npm run format` to fix formatting before committing; it rewrites the files with Prettier and formats the Go sources in the Docker test container. The quick check also measures coverage: backend statements across every package including `cmd` (95% minimum), the frontend including `demo` and `frontend/scripts` (95% statements, lines, and functions; 90% branches, set in `frontend/vitest.config.js`), and the root `scripts` (90% lines, branches, and functions). The reports are written to `backend/coverage/`, `frontend/coverage/`, and `coverage/`, all of which are gitignored.
- Keep all runtime data, company logos, and attachments out of Git and Docker build contexts. The `data/` and `backend/data/` directories are local-only; do not add placeholders or exceptions that make their contents trackable. Fresh installs must start with no job-selection records; synthetic records may be used in tests only. Never print private values while checking local state.
- Keep `.env` and secrets local. Add safe defaults to `.env.example`, pass settings through Compose to the process that consumes them, and document each new setting. Never put credentials in the example file.
- Show every user-visible string in the selected language. Add new strings to every dictionary in `frontend/public/js/locales/`; never hard-code visible text, `aria-label`, `title`, or `placeholder` values. Give every message the backend can show (errors, job import warnings, and generated text such as default stage titles) a translation in `frontend/public/js/utils/serverMessages.js` or `frontend/public/js/utils/labels.js`, store values in English and translate them only for display, and never translate user input. Give demo sample data wording in every language. `frontend/tests/unit/i18n.test.js`, `TestEveryServerMessageHasATranslation`, and `TestEveryLanguageRendersOnlyItsOwnText` enforce this; add new screens to `languageScreens` in `e2e/tests/language_ui_test.go`.
- Keep `frontend/privacy.html` accurate in every language: update it in the same PR whenever War Room starts collecting, storing, or sending data differently, including new Google scopes, third-party requests, cookies, or browser storage.
- Use SVG for icons. Do not use emoji or emoticons in the app or documentation.
- Keep comments short and useful. Use Google-style Go doc comments and JSDoc for exported interfaces; remove comments that merely narrate obvious code. Retain rationale for security-sensitive or non-obvious behavior.
- Check every external input (request bodies, query strings, path parameters, form and file data, MCP arguments) in one shared place: the helpers and limits in `backend/pkg/service/validate.go`, applied in the service layer so the API, the MCP tools, and imports refuse the same input. Give each refusal a translated message in `frontend/public/js/utils/serverMessages.js`, add a hostile-input case for every new route or tool in `backend/tests/integration/hostile_input_test.go`, and keep the README's Input limits table current.
- Keep functions at cyclomatic complexity 10 or lower and avoid cyclic package/module dependencies. Validate untrusted input, use parameterized SQL, preserve escaping and security headers, and bound request, file, and network resources.
- Make database changes with versioned migrations and tests covering new and existing data. Preserve user data; never replace a populated local volume with fixture data.
- When adding or reviewing a job process, critically select the concrete tools, platforms, languages, and databases central to the role for its Tech Stack. Omit broad concepts or skills (such as AI, LLMs, RAG, MCP, or vector databases), incidental mentions, optional technologies, and alternatives listed as equivalents; do not add every named item. Select canonical entries from the shared technology catalog; if a concrete core technology is missing, add it in Manage technologies and record known alternate names as aliases instead of creating duplicate entries. On every job card, display a known shorter alias or acronym in place of the full canonical name, and retain the canonical name as its tooltip. Do not infer technologies the posting does not mention.
- When a job posting names interviewers or describes hiring rounds, customize the matching interview stages with the round details and assign each named interviewer to the stage where the posting places them. Preserve the stated order, roles, and durations.
- When creating a job card, default its status to Waiting. If it has no referral, set its CV sent date to the card creation date and use the latest CV version already uploaded to the system. In the Company and role overview markdown field, copy the role description from the job posting link, preserving its formatting.
- Keep Go, npm, Docker base images, and GitHub Actions under weekly automated dependency version updates. CI scans production runtime images and dependency manifests daily, and fails if a vulnerability has no EPSS score, an EPSS score above `0.05`, or a CISA Known Exploited Vulnerability entry. CI also scans tracked source for secrets and runs Semgrep Community Edition's `p/security-audit` ruleset with findings treated as errors. The isolated Playwright test image is not a production runtime image and is not part of this vulnerability policy scan.
- Keep production Docker images multi-stage and minimal. Health checks run every 5 seconds; the test runner must wait for both isolated test services to be healthy.
- Use the root `VERSION` file as the only application release version for the frontend and backend together. Change only this file when the user requests a release bump; do not add duplicate app versions to package metadata or image labels. Keep `VERSION` at `0.0.1` for the initial release.
- For release commits, follow `.agents/skills/git-workflow/SKILL.md`: use `type: [vX.Y.Z] - summary`, assign one version per PR, and reuse it for every commit in that PR. Push only when the user explicitly requests it.
- For every PR that changes the app, update `CHANGELOG.md` with a dated entry for that PR's version. Start it with `Version X.Y.Z — YYYY-MM-DD`, followed by ` · Release: [vX.Y.Z](<release link>)` for a minor or major version, and include `Highlights`, `What changed`, and `References` sections. List the PR in `References` as `- <PR link> / <issue link>`, writing `noissue` when it has no issue. Keep patch entries so their changes remain traceable; include all unreleased patch entries in the next minor or major release entry.
- For every minor or major release, add a dated `CHANGELOG.md` entry with `Highlights`, `What changed`, and `References` sections, covering all changes since the previous published release. List every included pull request in `References` as `- <PR link> / <issue link>`, writing `noissue` when it has no issue. Add `Upgrade notes` when users must take manual action. After the release PR merges and CI passes, create and publish the matching GitHub Release tagged `vX.Y.Z`, using those notes as its release description; do not leave a completed release as version or changelog changes only. Never publish patch releases; include them in the next minor or major release.
- Always merge pull requests with squash so each PR adds one commit to `main`; do not use merge commits or rebase merges.

## Lint tools and limits

`npm run lint` is the one lint command; the quick check, the Docker test image and CI all run it. It checks formatting (`gofmt`, `goimports`, Prettier), Go with `golangci-lint`, the frontend quality rules, types, and then `npm run lint:extra`, which runs every tool below. Run one tool with its own script.

| Script                   | Tool and version                        | Checks                                                                    |
| ------------------------ | --------------------------------------- | ------------------------------------------------------------------------- |
| `npm run lint:js`        | ESLint 10 and `eslint-plugin-jsdoc` 65  | Syntax, unused code, `==`, `var`, `eval`, JSDoc tags, types, and comments |
| `npm run lint:css`       | stylelint 18 (recommended rules)        | CSS errors and duplicate selectors or properties                          |
| `npm run lint:html`      | html-validate 11                        | HTML validity and accessibility                                           |
| `npm run lint:json`      | Node `JSON.parse`                       | Every `.json` file, lock files included                                   |
| `npm run lint:shell`     | shellcheck 0.11.0                       | Shell scripts                                                             |
| `npm run lint:yaml`      | yamllint 1.38.0 (`config/yamllint.yml`) | Every YAML file                                                           |
| `npm run lint:workflows` | actionlint 1.7.12                       | GitHub Actions workflows                                                  |
| `npm run lint:docker`    | hadolint 2.12.0                         | Every Dockerfile                                                          |
| `npm run lint:nginx`     | `nginx -t`                              | `frontend/nginx.conf` with its security headers                           |

The JavaScript tools are pinned in `frontend/package.json`; the Docker test image (`e2e/Dockerfile`) installs the other tools at pinned versions with checked SHA-256 sums, so nothing is downloaded when the tests run. Outside Docker the shell, YAML, workflow, Dockerfile and nginx tools must be installed (the `config/Brewfile` lists them); `LINT_SKIP_HOST_TOOLS=1 npm run lint` skips the ones that are missing on a development host, and never skips anything when `CI` is set.

Limits, all checked automatically:

- JavaScript functions: at most 10 paths (cyclomatic complexity, counted by `frontend/scripts/check-quality.mjs`, which scans all first-party JavaScript) and about 60 lines (blank and comment lines are not counted; the callbacks of test `describe()` blocks are exempt).
- Go functions: `cyclop` allows at most 10 paths, which is stricter than the project limit of 15, and `funlen` allows 60 lines. Tests are included.
- Comments: Go doc comments follow the Google style (`godot` requires a complete sentence ending in a period on declarations, `revive` requires doc comments on exported names and a package comment); JavaScript uses JSDoc, checked by `eslint-plugin-jsdoc` and by the quality script for exported names.

Findings that existed before a rule was added are recorded as exceptions instead of being hidden:

- `frontend/lint-exceptions.json` lists, per tool and rule, the number of findings allowed in each file (`eslint`, `stylelint`, `html-validate`), and the functions over the complexity or length limit as `path:function` with their current value (`quality`); `quality.reasons` says why an entry cannot be fixed.
- `backend/.golangci.yml` can list Go findings in a block between `# baseline-begin` and `# baseline-end`, one entry per function or file; the block is empty today and is left out.

A finding that is not listed fails the lint, and so does an entry that no longer matches a finding, so removing an exception is part of fixing the code. Never add or raise an exception to make a new finding pass. After fixing findings, run `npm run lint:js -- --tighten` to lower the recorded counts in `frontend/lint-exceptions.json`; for functions and Go entries, edit the value or delete the entry.

## Checks before handoff

Before committing a PR that changes files outside documentation and agent skills, run `docker compose --project-name war-room-precommit up --build --abort-on-container-exit --exit-code-from test test`. It verifies the single root version source, formatting, Go and JavaScript quality rules, backend, frontend, and root script coverage (backend 95%, frontend per `frontend/vitest.config.js`, scripts 90%), backend integration, and Go Playwright tests in order inside Docker. The Playwright tests include a check of every main screen in every supported language, and the backend tests include the MCP route coverage check. Then run `docker compose --project-name war-room-precommit down`, even if a check fails. PRs limited to documentation or agent skills can skip the full suite. For every PR, run `git diff --check` and inspect staged and untracked files; validate Compose changes when Compose files change. Report blocked checks. Production readiness still requires `AUTH_ALLOWED_EMAILS`, `AUTH_TOKEN_ENCRYPTION_KEY`, and `GOOGLE_BACKUP_ENCRYPTION_KEY` to be set to real values, `SESSION_COOKIE_SECURE` left at its default `true`, and the app served over HTTPS (the session cookie is dropped over plain HTTP); never claim production readiness when any of those does not hold.

The README is a short human onboarding guide. These instructions and `.agents/skills/pre-commit/SKILL.md` are the operational checklist; do not assume a contributor or agent has read the full README.
