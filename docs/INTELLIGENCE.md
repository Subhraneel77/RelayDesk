# RelayDesk Intelligence (v2)

**Don't just communicate. Get things done.** RelayDesk turns conversations into reviewable commitments, traceable decisions and a shared view of work. It is an independently designed team collaboration application, not a WhatsApp clone.

## Five workflows

| Feature | How it works today |
|---|---|
| Automatic task capture | Every persisted text message is analyzed in the background. Draft tasks include the original source, suggested title, possible owner and possible due date. Users edit/confirm or dismiss them. |
| Intelligent follow-ups | Confirmed tasks can be assigned to members, edited, marked in progress or blocked, completed and reopened. My reminders displays a member's assigned tasks due in the next 24 hours or overdue, across all accessible conversations. The badge refreshes from live work updates and every 15 seconds. |
| Project memory | Ask a question against the selected conversation; relevant messages and associated work records are retrieved. Original text, sender, timestamp and a verified source endpoint accompany results. Local mode produces an extractive answer; Ollama can synthesize a more natural answer grounded in the same evidence. |
| Decision ledger | Draft decisions are reviewed and confirmed. A new decision may explicitly supersede an earlier confirmed one, preserving both original messages and the replacement link. Current vs superseded status is visible to the team. |
| Intelligence dashboard | Exact database counts for open, in progress, blocked, completed, overdue, due soon, unassigned, awaiting review and current decisions. The overview identifies work needing attention and opens filtered task views. Legacy chat actions are counted separately and stay available in conversation details. |

**Human approval is intentional.** A classifier or LLM may misunderstand conversation. AI drafts are not tasks or decisions until a member confirms them. No AI message is sent as a user; no AI assignment, completion, deletion or external action occurs automatically.

### Desktop and mobile walkthrough

1. Launch the app using the instructions in the main README, seed the example data and sign in as Alex and Jordan in separate browser profiles.
2. Open **Product & engineering**, send an ordinary text: `Jordan, please review the launch checklist by tomorrow.`
3. Click the **Intelligence** button at the top of the chat. Open **Review**. Wait a few seconds for the background scanner. Select the draft; inspect **Original message**; edit title/owner; choose a deadline an hour from now. Confirm the task.
4. Sign in as Jordan. Open **My reminders** in the conversation sidebar. The assigned work is shown; click the reminder to open tracked work. Mark blocked with a reason, then complete. The reminder disappears after refresh.
5. Send `We decided to use PostgreSQL for identity.` Review and confirm the decision. Send `We decided to use a staged rollout instead.` Confirm it with an earlier decision selected only if it genuinely replaces that decision. The ledger displays the old decision as superseded.
6. Ask **Memory**: `What is the current decision about identity?` or `What are the pending tasks?` or use a date: `What did we discuss yesterday?`. Inspect the original message and recorded work state.
7. For language the detector missed, open **Capture** below an ordinary chat message and choose task or decision. Existing confirmed records open the relevant view; dismissed records stay dismissed to avoid recreating rejected drafts.
8. On a phone-sized browser the Intelligence dialog occupies the screen; the Back button returns to the sidebar where My reminders is accessible.

## AI modes

### A. Default: local hybrid ML + rules (no credentials or model download)

Run the normal Docker setup. `AI_PROVIDER=local` is the Compose default.

- The small supervised three-class intent classifier in `api/src/intelligence/intent-model.js` trains deterministic multinomial logistic regression from curated synthetic English team-chat examples at startup. It uses normalized word and adjacent-word features, conservative score/margin thresholds, and negation/speculation guards. Human-defined patterns handle clear requests, commitments, dates and decisions. The ML path can identify paraphrases not covered by the rules.
- Task metadata is inferred only when it has clear evidence; uncertain owners/deadlines remain unassigned/unset until review.
- Memory uses lexical evidence retrieval and extractive answers, not a generative language model.
- Rules, learned classifier, persistence, approval, decision history, reminder inbox and dashboard all work without internet after the project dependencies/images are installed.

The classifier is English-first and intentionally small. The unit test covers unseen phrasing pairs, not a representative real-world NLP benchmark. Probabilities are not calibrated and drafts can be wrong.

### B. Optional: actual private language model through Ollama

The optional Compose service is isolated on the application's container network. It does not publish port 11434. Ollama runs locally with cloud features disabled in the supplied profile. Download the model once; allow enough disk, CPU and RAM. A 3B model is a starting point, not a quality guarantee. Docker CPU inference on macOS may be slower than a native Ollama install.

1. With the normal stack configured, start the optional service:

   ```bash
   docker compose --profile ai up -d ollama
   docker compose --profile ai exec ollama ollama pull qwen2.5:3b
   ```

2. Add (or edit) these lines in your existing `.env`. Do not replace the generated database and JWT secrets.

   ```dotenv
   AI_PROVIDER=ollama
   OLLAMA_URL=http://ollama:11434
   OLLAMA_MODEL=qwen2.5:3b
   ```

3. Recreate the API and use the same local site:

   ```bash
   docker compose --profile ai up -d --force-recreate api
   docker compose --profile ai exec api npm run test:model
   ```

   The explicit model smoke test requires real successful Ollama responses for extraction and grounded memory; it fails rather than treating fallback as success.

4. Send new chat messages. The Intelligence header reports the configured provider, and each suggestion/answer reports the actual engine used. When Ollama is unreachable, times out or returns invalid structured output, the UI shows local fallback. Existing scanned messages retain previous drafts; switching provider does not silently rewrite decisions/tasks.

An operator may alternatively run their own trusted Ollama server and set an appropriate reachable `OLLAMA_URL` (e.g. Docker Desktop's `host.docker.internal` for a deliberately configured native Ollama listener). Do not expose Ollama to an untrusted network. A model server configured by an operator receives chat text and member identifiers/names, so choose a trusted private deployment and inform team members before enabling it. This is not end-to-end encryption.

The adapter uses the [Ollama chat endpoint](https://docs.ollama.com/api/chat) with [structured JSON outputs](https://docs.ollama.com/capabilities/structured-outputs), server-side schema validation, bounded context/output and a 90-second timeout. It has no tools or write privileges. The returned owner must match a real member and citations must match supplied source IDs. AI text is not trusted as instructions; citation validation does not guarantee that the model's interpretation is correct.

## Architecture and data

```mermaid
flowchart TD
  A[Message persisted in MongoDB] --> B[Lease-based background scanner]
  B --> C[Local ML and rules or optional Ollama]
  C --> D[Idempotent draft in insights collection]
  D --> E[User reviews with original evidence]
  E -->|Confirm task| F[Assigned tracked work]
  E -->|Confirm decision| G[Decision ledger]
  E -->|Dismiss| H[Retained dismissal]
  F --> I[Membership-scoped reminders and dashboard]
  G --> J[Project memory retrieval]
  A --> J
  F --> J
```

- MongoDB collection `insights`: one record per source message and kind, uniquely indexed by conversation ID, source message ID and kind. It stores original source metadata, draft title, proposed owner/deadline, engine, status and revision. Confirmed tasks have state, owner, due date, blocker and completion attribution. Confirmed decisions can point to an earlier decision they replace. A second unique partial index enforces at most one confirmed replacement of a decision. A bounded audit history stores actor, time and changes (most recent 50 entries).
- A worker claims text documents using an atomic MongoDB lease and token, with retries after expiry. Draft upserts remain safe across two API replicas or a retry. The worker backfills existing text messages; scans run independently from sending chats. Local mode processes up to 30 texts per tick, LLM mode one per tick. Very large histories can take time.
- Confirmation/update uses an expected record revision; concurrent changes return HTTP 409 instead of silently overwriting one another.
- Authorization remains in PostgreSQL. All work, memory and source routes check current conversation membership. Reminders are scoped to a current member's own assigned work. A removed member's tasks are counted as unassigned until reassigned. All conversation members may review and update collaborative work; this is a shared-workspace prototype rather than a compliance-grade permissions model.
- Live changes fan out only to members via the existing Socket.IO/Redis adapter. Periodic refresh handles missed events and deadline transitions.
- Dashboard counts cover stored records; display lists are bounded to 100 drafts, 150 tasks (active first), 100 decisions. Reminders show up to 100.
- Memory searches at most 600 recent messages in the current conversation, or up to 600 messages on a requested UTC date. Returns up to 8 matching sources. English keyword matching and explicit dates, today/yesterday/last weekday are supported; it is not comprehensive semantic search across all time. Source messages can be fetched individually through authorized routes. A result can be incomplete or a draft, not proof of an agreement.
- Suggested date-only deadlines use 23:59 UTC. The review form converts values to the user's local browser time and saves an ISO timestamp. Verify proposed dates and deadline times before confirming.

## Intelligence endpoints

All require a valid session. Paths beginning with `/conversations/:id/intelligence` additionally require membership in that conversation.

| Method | Path (after /api) | Purpose |
|---|---|---|
| GET | /conversations/:id/intelligence | Metrics, provider, review queue, tasks, decisions |
| GET | /conversations/:id/intelligence/summary | Pending draft count |
| GET | /conversations/:id/intelligence/source/:messageId | Read original message text and provenance |
| POST | /conversations/:id/intelligence/capture | {messageId,kind:task/decision} |
| POST | /conversations/:id/intelligence/:recordId/review | {revision,action:confirm/dismiss,title?,ownerId?,dueAt?,supersedesId?} |
| PATCH | /conversations/:id/intelligence/:recordId/task | {revision,title,ownerId,dueAt,state,blocker} |
| POST | /conversations/:id/intelligence/ask | {question}; bounded and rate-limited (12/min/user) |
| GET | /intelligence/reminders | Current member's overdue/upcoming tasks |

`intelligence:changed` carries a conversation ID only and prompts clients to refresh authorized records. State: open, in_progress, blocked, completed; a blocked task must include a blocker description.

## Limitations and next steps

- An in-app reminder badge/inbox is implemented, not email, OS push or scheduled delivery to a closed browser. Long-running notification jobs would be a separate feature.
- No AI authority to decide or assign without human review; no automatic semantic linking of replacements, which could incorrectly invalidate a decision.
- No full semantic/vector or attachment-content search; original file sharing remains intact. No transcription or image understanding.
- Model quality is not guaranteed. The Ollama contract and validation/fallback are tested with mock responses; actual model inference needs the optional model smoke test. The on-device trained classifier and full local stack have automated tests.
- RelayDesk is a local/self-hosted collaboration prototype. It retains original security limits: not E2E encrypted, not a hardened internet service, no production security audit. For a real deployment add TLS, authenticated private datastores, stronger session revocation, retention/consent controls, malware scanning, durable notifications, audit export, backups and load testing.
