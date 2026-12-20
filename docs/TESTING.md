# Testing RelayDesk

## Automated

Start a disposable local stack first.

```bash
docker compose exec api npm test
docker compose exec api npm run test:integration
```

The integration suite uses uniquely named accounts and real services; it is not mocked. It leaves test data in the disposable databases. Avoid repeated runs against production or personal data.

For the frontend model:
```bash
cd web
npm ci
npm test
npm run build
```

The integration test supports `TEST_API_URL` (defaults to http://127.0.0.1:4000) and `TEST_SECOND_API_URL` when two API endpoints are independently reachable. The alternate endpoint is used for the recipient socket, proving cross-process broadcasts rather than local-only socket communication.

## Manual browser checklist

| Test | Expected outcome |
| --- | --- |
| Register two fresh accounts | Separate users; cookie session survives page reload |
| Search teammates and create a direct chat | Both users see one conversation; creating it again reuses it |
| Direct and group messaging | Instantly visible to connected participants without refresh |
| Type and pause | Other users see typing status, then it disappears |
| Close one of two windows for the same user | User remains online if another socket is connected |
| Read message | Blue check appears when recipient opens a focused, visible chat |
| Send action item and resolve it from recipient | Action moves out of open list; message shows resolver |
| Create group; promote, demote and remove another user | Admin can manage other members; removed user loses new access |
| Upload PNG and PDF, download each | Image preview and filename/size; authorized download |
| Send multiple messages, load older | No duplicate history rows; scroll position preserved |
| Stop API, queue a message, restart | Pending text automatically sends on reconnect |
| Reload an existing online conversation | Stored messages still visible |
| Resize to phone width | Conversation navigation and details remain accessible |
| Start two API replicas | Live events traverse Redis adapter |

## Validation record

- API unit tests: 5 passed (input validation, image signature and file constraints).
- Frontend model tests: 2 passed (deduplication/monotonic receipts, presentation helpers).
- Vite production build: successful.
- Live integration suite: passed using Node.js 24, PostgreSQL 17.12, MongoDB 7.0.14 and Redis 7.4.2 (two Node API processes and authenticated Socket.IO clients).
- Real browser smoke test: passed with two isolated Chromium sessions, verifying sign-in, online presence, live message delivery and an action resolution. Screenshots captured from the working UI. An additional live smoke test stopped the API, queued a message, restarted the API and verified one persisted copy after reload. A 390 px mobile browser verified conversation navigation and the details panel.
- Compose configuration was parsed as YAML. Docker Engine was not installed in the development environment, so actual image builds and container orchestration need smoke testing on your Mac.

Actual test status is not a production security audit, deployment certification or performance benchmark.

## Optional browser smoke test

This is separate from application dependencies. With the local Compose stack running, explicitly seed demo data, then run in a Python virtual environment with Playwright:

```bash
docker compose exec api npm run seed
python3 -m venv .venv
source .venv/bin/activate
pip install playwright
python -m playwright install chromium
python scripts/browser-smoke.py
```

Use a clean seeded development database for the demonstration. The script opens two isolated browser sessions, signs in, verifies presence, sends a live message and resolves an action across users. It creates demo messages in the sample group.

A GitHub Actions workflow is supplied for backend unit tests, frontend build/tests and a disposable Docker-based integration run. The workflow itself has not yet been executed on GitHub.

## Intelligence edition — v2 validation record

Verified against the actual local services (Node.js 24.24, PostgreSQL 17, MongoDB 7.0.14, Redis 7.4.2).

| Check | Result |
|---|---|
| Backend unit/contract suite | PASS — 12 tests (5 original + 7 intelligence) |
| Frontend model suite | PASS — 2 tests |
| Production Vite build | PASS |
| Original live integration suite | PASS — direct/group messaging, deduplication, RBAC, file authorization, paging, receipts, action resolution |
| Intelligence live integration suite | PASS — two API processes, automatic durable drafts, duplicate sends, cross-process notifications, stale/concurrent approval conflict, owner membership, overdue/blocker/completion/reopen, reminders, decision supersession, scoped evidence search, non-member/cross-conversation denial, manual capture/dismissal, removed member access |
| Intelligence browser smoke | PASS — two independently authenticated sessions, live draft creation, original-message source, task approval with owner/deadline, decision replacement, memory with citation, personal reminders, editing/blocking/completion, 390px mobile layout and memory |
| Original live browser regression | PASS — presence, live chat, original action resolution, stop/restart API, offline outbox retry, single saved copy after reload and mobile navigation |
| Ollama adapter | PASS — schema, owner/citation validation, fallback, actual HTTP request/response against a loopback contract fixture. **Not a real LLM inference test.** |
| Real Ollama model | NOT RUN — model binaries/weights are unavailable in this execution environment; optional `npm run test:model` requires a downloaded running model and fails if inference falls back |
| Docker Compose | YAML parsed, optional Ollama service internal-only. Actual Docker builds and Mac container launch NOT RUN (Docker Engine unavailable) |

The browser screenshots in this directory were captured from the running app with sample users and synthetic demo conversations. They are not static mockups.

### Reproduce

From the repository root, start the base stack in its default local mode.

```bash
bash scripts/setup-env.sh
docker compose up -d --build
docker compose exec -T api npm test
docker compose exec -T api npm run test:integration
docker compose exec -T api npm run seed
```

For the new browser suite on a disposable seeded local database:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install playwright
python -m playwright install chromium
python scripts/intelligence-smoke.py
```

Optional `RELAY_SCREENSHOTS=docs` writes fresh evidence screenshots. `RELAY_BASE_URL` and `RELAY_CHROMIUM` override the default website and browser executable. The test modifies demo work; do not use on a real team workspace.

For model testing, follow [INTELLIGENCE.md](INTELLIGENCE.md#b-optional-actual-private-language-model-through-ollama); the real-model suite is deliberately separate so ordinary tests do not require a multi-gigabyte download.

The recorded successful run used two directly launched Node processes and live datastores, not containers. These results establish functional prototype behavior, not a penetration test, production reliability guarantee, real-world classifier accuracy study or internet-scale load benchmark.

## Contextual intelligence and model-regression record — 2026-12-20

This section supersedes earlier test counts, not the historical v2 live-service record.

| Check | Result |
| --- | --- |
| Backend unit/contract (`npm test --prefix api`) | PASS — 23 top-level tests, including 39/39 context challenge scenarios |
| Frontend model (`npm test --prefix web`) | PASS — 2 top-level tests |
| Production frontend build | PASS |
| Production local intent (model regression) | PASS — 139/160 correct, 0.874 macro-F1; see [baseline](../eval/BASELINE.md) |
| Regression gate | PASS — macro-F1 ≥ 0.84, each class F1 ≥ 0.78; explicit failing gate also returned status 1 |
| Integration suite | 3 top-level suites; supplied in the repo, not rerun here because Docker/database services were unavailable |
| Real Ollama model | Not run; HTTP fixture tested, real inference requires the configured model |
| GitHub Actions | Workflow updated to run the eval and two API replicas; execution requires pushing to GitHub |

The contextual approval service's storage/race/recovery behaviors are exercised by in-memory collection test doubles; this is not a substitute for live MongoDB integration. The README animation uses the existing real v2 screenshots, not new live video. The single-message regression set is synthetic and does not prove real-world accuracy or multi-turn linking accuracy.

Run the model regression independently of the stack from the repository root:

```bash
npm ci --prefix api
python3 eval/run_eval.py --min-f1 0.84 --min-class-f1 0.78
```

The Python entry point runs the production JavaScript provider and writes `eval/results.json`; CI stores a fresh result artifact. See [setup](SETUP.md) for the disposable two-replica integration commands.
