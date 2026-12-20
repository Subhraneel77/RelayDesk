![14-second RelayDesk walkthrough from captured application screens: message, AI suggestion, review, tracked work](docs/relaydesk-demo.gif)
# RelayDesk
**RelayDesk turns team chat into tracked work.** An intent classifier surfaces tasks, reminders and decisions from conversations — every suggestion is editable, source-linked, and requires human confirmation.
- **Stack:** React · Node.js / Express · Socket.IO · PostgreSQL · MongoDB · Redis · Docker
- **Role:** Full-stack & AI engineering portfolio project · [Subhraneel Haldar](https://github.com/Subhraneel77)
- **Status:** Active development
- **Demo:** [Application walkthrough](docs/relaydesk-demo.gif) · [Screenshots](docs/intelligence-overview.png) · [Run locally](#quickstart)
[![Local tests](https://img.shields.io/badge/local%20tests-25%20passing-brightgreen)](docs/TESTING.md)
[![Intent macro F1](https://img.shields.io/badge/intent%20macro--F1-0.874-0e7490)](eval/BASELINE.md)
[![CI](https://github.com/Subhraneel77/RelayDesk/actions/workflows/ci.yml/badge.svg)](.github/workflows/ci.yml)
> **Results:** 0.874 macro-F1 · 86.9% accuracy (139/160 synthetic labeled messages) · 25 automated tests passed locally · 39/39 contextual regression scenarios passed.
>
> Warmed local inference: p95 **0.036 ms** over 1,600 sequential calls (Node 24.24, AMD EPYC x64; excludes database, network and UI).
*The 14-second animation uses screenshots captured during the earlier live v2 browser smoke test, not a continuous screen recording. Scores and counts are measured local results for the current contextual implementation, not production-scale claims. See [evaluation](#evaluation--quality) and [validation record](docs/TESTING.md).*
## What makes RelayDesk different
Chat history is not a task system. RelayDesk bridges free-form conversation and durable, accountable work without letting AI silently change the team's commitments.
- **Contextual task linking:** “Let's push that to Monday” can resolve to an earlier open task, with ranked candidates, source messages and the proposed deadline. Ambiguous references require an explicit choice.
- **Human-reviewed intelligence:** tasks, deadlines and decisions are proposed, never automatically confirmed. A revision-checked approval updates the original record and preserves change history.
- **Grounded workspace memory:** retrieve relevant chat evidence and approved work/decisions with source links; superseded decisions remain inspectable.
- **Real-time collaboration:** direct/group chat, presence, receipts, attachments, offline retry, personal reminders and a shared work dashboard.
[Review queue](docs/intelligence-review.png) · [Tracked work](docs/intelligence-tasks.png) · [Memory with evidence](docs/intelligence-memory.png) · [Decision ledger](docs/intelligence-decisions.png)
    Client["React client"] -->|"HTTP / WebSocket"| Proxy["Nginx"]
    Proxy -->|"HTTP + sockets"| API["Express / Socket.IO<br/>API replicas"]
    API -->|"Identity + membership"| PG[("PostgreSQL")]
    API -->|"Persist chat + work"| Mongo[("MongoDB")]
    API <-->|"Pub/Sub + presence"| Redis[("Redis")]
    Mongo -->|"Lease unprocessed messages"| Worker["Intelligence worker<br/>in API"]
    Worker -->|"Bounded history + candidates"| Classifier["Local ML + rules<br/>or Ollama"]
    Classifier -->|"Validated draft"| Worker
    Worker -->|"Persist pending review"| Mongo
    Mongo -->|"Read drafts"| API
    API -->|"Review queue + source links"| Client
    Client -->|"Confirm / edit / dismiss"| API
**Why polyglot persistence?** PostgreSQL keeps users, transactional group membership and roles consistent. MongoDB stores ordered chat documents, source-linked suggestions and evolving task state with indexes and revision checks. Redis handles transient presence, rate-limit counters and cross-replica Socket.IO fanout without becoming the durable message store.
### AI pipeline
1. Persist an authenticated message; acknowledge it with a client UUID.
2. A lease-based worker retrieves earlier messages and eligible task candidates within that conversation.
3. Local lexical rules and a trained lightweight text classifier detect intent; the learned fallback requires a score ≥ 0.72 and a margin ≥ 0.35. Contextual ranking separately handles deadline revisions and ambiguity.
4. Persist a pending suggestion with evidence, candidate task IDs and any proposed owner/deadline. Ollama's structured responses are schema-validated before use.
5. The team reviews, edits, confirms or dismisses the proposal. Only confirmation creates/changes tracked work or a decision; dated confirmed tasks feed reminders. Source links and revision history are retained.
Ollama integration is implemented and documented, **disabled by default in CI for determinism**. HTTP adapter/fallback behavior is tested; real inference with `qwen2.5:3b` requires a running model and has not been measured in this evaluation. [AI design and setup](docs/INTELLIGENCE.md).
## Evaluation & quality
**Model regression** tests the actual production local provider, not a separate demo classifier. The versioned [160-message golden set](eval/golden.json) is developer-authored synthetic English workplace text (40 examples per outcome), labeled before inference; no model changes were made to reach these scores.
| Outcome | Precision | Recall | F1 |
| --- | ---: | ---: | ---: |
| Undated task | 0.778 | 0.875 | 0.824 |
| Reminder-eligible task | 1.000 | 0.900 | 0.947 |
| Decision | 0.972 | 0.875 | 0.921 |
| Noise (no draft) | 0.786 | 0.825 | 0.805 |
| **Overall** | — | — | **0.874 macro-F1** |
**CI gate:** macro-F1 ≥ 0.84 and every class F1 ≥ 0.78. [Full baseline, confusion matrix, methodology and observed errors](eval/BASELINE.md) · [Machine-readable predictions](eval/results.json).
npm ci --prefix api
python3 eval/run_eval.py --min-f1 0.84 --min-class-f1 0.78
Reminders are dated task suggestions, not a separate native classifier class. Raw three-class classifier: **0.867 macro-F1**, 87.5% accuracy. Single-message evaluation does not measure multi-turn reference resolution; contextual regression tests exercise that separately. The synthetic set exposes missed implicit requests, shorthand dates and false positives on noise; independent real-chat annotation is still needed.
## Reliability & guardrails
**AI cannot directly create confirmed tasks, approve decisions or change deadlines.** Every suggestion enters a human-controlled review queue with original-message evidence.
| Safeguard | Implementation |
| Idempotency | Client UUID + unique message index; unique source/kind for drafts; revision compare-and-set and durable approval receipts |
| Input validation | Zod schemas for request and socket payloads; structured model output validation |
| Identity and authorization | bcrypt password hashing; signed JWT in HttpOnly cookie; membership checks for conversations, files and intelligence |
| Abuse controls | Redis-backed auth rate limiting (20 attempts/min/IP); socket send/typing throttles; bounded payloads |
| Model resilience | Local fallback on invalid responses, timeout or unavailable Ollama; only known candidate/owner/source IDs accepted |
| Concurrency | Worker leases, retryable pending approvals, revision checks and source history prevent duplicate deadline changes |
**Failure modes**
- Ollama unreachable or invalid output → degraded local fallback; the actual engine is surfaced.
- Low model score, unclear date or competing references → no learned draft or a reviewable unresolved proposal. The human can manually capture missed tasks.
- Redis fanout disruption → durable messages remain in MongoDB; cross-replica live events and presence can be delayed/lost. Reconnection/history re-sync reconciles stored chat, but this is not guaranteed uninterrupted delivery.
- Concurrent edit or interrupted deadline approval → reject a stale revision or recover the reserved change idempotently; re-review conflicts.
## Testing
| Category | Coverage | Count / current status |
| Backend unit & contract | Validators, local intent, Ollama HTTP schema/fallback, context and approval recovery | **23 passed** |
| Frontend unit | Deduplication, monotonic receipts, chat presentation | **2 passed** |
| Model regression | Golden single-message outcomes; per-class F1 gate | **160 cases, gate passed** |
| Context challenge set | Typos, ambiguity, long-range references, negation, dates | **39/39** (inside backend tests) |
| Live integration | Auth/RBAC, attachments, paging, receipts, two-replica fanout, task/decision lifecycle and deadline approvals | **3 test suites** (run in CI; current live stack not rerun here) |
The [CI workflow](.github/workflows/ci.yml) runs unit tests, production web build, model regression and live-service tests against disposable PostgreSQL/MongoDB/Redis and two API replicas. Previous v2 live/browser checks ran against actual local services; the new CI workflow and contextual live suite still require confirmation on GitHub Actions. [Detailed test commands and validation history](docs/TESTING.md).
## Quickstart
Requires Docker with Compose. From the repository root:
bash scripts/setup-env.sh
docker compose up -d --build
Open [localhost:3000](http://localhost:3000). Create an account, or seed a disposable demo workspace using `docker compose exec -T api npm run seed`.
[Full setup: macOS, demo credentials, tests, scaling and Ollama](docs/SETUP.md) · [API reference](docs/API.md) · [Intelligence design](docs/INTELLIGENCE.md)
## What I'd build next
- Stream intent processing with bounded conversation retrieval and observable worker lag.
- Calibrate confidence on independently annotated multi-turn conversations; measure abstention and false positives.
- Add structured inference/feedback logging and drift checks without exposing sensitive chat text.
## License
No license is declared in the supplied project baseline. A public repository is not an open-source license by itself; the maintainer must choose a license before describing reuse rights.
