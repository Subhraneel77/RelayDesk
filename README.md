# RelayDesk

**RelayDesk Intelligence v2 — Don't just communicate. Get things done.**

Real-time team messaging with AI-assisted task capture, intelligent follow-ups, grounded project memory, decision tracking and a shared intelligence dashboard.

RelayDesk is a full-stack collaboration application built around an idea that goes beyond sending messages: teams should be able to turn a conversation into something actionable without leaving the conversation. It is an independently designed implementation of the real-time chat architecture described in the project brief.

## Start here: intelligence edition

[**Intelligence guide**](docs/INTELLIGENCE.md) · [Testing](docs/TESTING.md) · [Interview guide](docs/INTERVIEW_GUIDE.md)

The original real-time chat remains intact. This version adds a background intent classifier (trained local ML + rules by default), optional real Ollama LLM integration, a review queue, assigned tasks with deadlines and blockers, a cross-conversation reminder inbox, source-linked project memory and a decision ledger. Every AI suggestion is editable and needs a human confirmation.

![Live intelligence dashboard](docs/intelligence-overview.png)

[Review suggestions](docs/intelligence-review.png) · [Decision ledger](docs/intelligence-decisions.png) · [Project memory](docs/intelligence-memory.png) · [Personal reminders](docs/intelligence-reminders.png) · [Tracked tasks](docs/intelligence-tasks.png) · [Mobile intelligence](docs/intelligence-mobile.png)

**Quick start on Mac:** unzip, open Docker Desktop, run `bash scripts/setup-env.sh`, `docker compose up -d --build`, then `docker compose exec api npm run seed`. Open http://localhost:3000 and sign in as Alex or Jordan using the sample credentials below. Local mode needs no API key or model download. See the [intelligence guide](docs/INTELLIGENCE.md) to enable Ollama, test the real model and understand privacy/accuracy limits.

## Contents

- [Intelligence guide](docs/INTELLIGENCE.md)
- [Interface preview](#interface-preview)
- [What it does](#what-it-does)
- [Why RelayDesk is different](#why-relaydesk-is-different)
- [Technology stack](#technology-stack)
- [Architecture](#architecture)
- [Run on macOS with Docker](#run-on-macos-with-docker)
- [Try the demo](#try-the-demo)
- [Project structure](#project-structure)
- [Data model](#data-model)
- [API and real-time events](#api-and-real-time-events)
- [Tests and quality checks](#tests-and-quality-checks)
- [Scaling demonstration](#scaling-demonstration)
- [Design decisions and limitations](#design-decisions-and-limitations)
- [Recruiter walkthrough](#recruiter-walkthrough)

## Interface preview

The following screenshots were captured from the running local application using the seeded demonstration accounts.

![RelayDesk conversation with live status, receipts and action-item panel](docs/workspace.png)

[View the sign-in screen](docs/sign-in.png) · [View the mobile layout](docs/mobile.png)

## What it does

RelayDesk supports direct conversations and group chats for project teams, student groups, small businesses and engineering teams that need a shared place to discuss work, transfer documents and follow up on decisions.

| Capability | Implementation |
| --- | --- |
| Account registration and login | JWT in an HTTP-only cookie; bcrypt password hashing; input validation |
| 1-to-1 messaging | One conversation per pair of users, live delivery with Socket.IO |
| Group conversations | Invite teammates, rename groups, add/remove members, promote/demote administrators |
| Presence and typing indicators | Redis socket leases and ephemeral, membership-checked typing events |
| Sent, delivered and read status | Persistent per-recipient acknowledgement arrays and visual check marks |
| Message history | MongoDB, database-backed history and cursor-based pagination |
| Images and documents | Authenticated upload/download, image previews, 8 MiB limit |
| Search and navigation | User directory search, conversation search, direct/group filters |
| Action items | Turn a message into a tracked task; resolve it with attribution and timestamp |
| AI-assisted work | Local learned intent + rules, optional Ollama, human-reviewed source-linked drafts |
| Reminders and project memory | Assigned due/overdue tasks; bounded evidence retrieval, decision ledger and work dashboard |
| Offline outbox | Browser-local pending text and action messages; automatic acknowledgement-based retries |
| Horizontal fanout | Redis-backed Socket.IO adapter connects users on different API processes |
| Containerised setup | Docker Compose, health checks, persistent PostgreSQL and MongoDB volumes |

### Why RelayDesk is different

The v2 intelligence layer connects conversation evidence to reviewed work and decision state. Unlike a generic chat assistant, it persists approved commitments and allows teammates to inspect the exact source, ownership, deadlines and changes. See the [architecture, AI modes and limitations](docs/INTELLIGENCE.md).

Most portfolio chat applications stop after demonstrating that a WebSocket can send text. RelayDesk focuses on a realistic product problem and a distributed-systems problem:

1. **Actionable collaboration.** A teammate can send a normal message or a structured action item. The right-hand panel displays open actions; a member may resolve an action, which updates the original message and records the resolving user's name and timestamp. This is intentionally a small workflow, not a second project management application.
2. **Retry-safe delivery.** The client creates a stable UUID for each outgoing text/action or current file upload. MongoDB enforces uniqueness across conversation, sender and client UUID. A retry (including after a lost acknowledgement) returns the existing message, rather than inserting a duplicate. Pending text/action messages survive a browser reload where local storage is available.
3. **Distributed messaging without making Redis the history store.** PostgreSQL remains the authority for membership, MongoDB stores durable history, and Redis distributes ephemeral events and presence between API instances. Users reconnect and fetch history rather than depending on Pub/Sub replay.

## Technology stack

| Layer | Technology | Purpose |
| --- | --- | --- |
| Browser | React 19 | Component-based application and state-driven chat interface |
| Build tooling | Vite | Fast development server and optimised production bundle |
| Runtime | Node.js 22+ | Runs API, WebSocket events and asynchronous I/O |
| HTTP | Express 5 | REST routes, validation, authentication, upload and error handling |
| Live transport | Socket.IO 4 | Bidirectional WebSocket messaging, acknowledgements and reconnection |
| Authentication | JSON Web Token (JWT) | Signed, time-limited session identity checked at HTTP and WebSocket boundaries |
| Credential storage | bcryptjs | Salted password hashes; passwords are not stored in plaintext |
| Relational storage | PostgreSQL 17 | Users, direct/group conversations, membership, role constraints and transactional changes |
| Document storage | MongoDB 7 | Message content, attachments, receipt arrays, action-item state and history pagination |
| Cache / fanout / presence | Redis 7.4 | Short-lived directory cache, auth rate limiting, connection leases and Pub/Sub |
| Multi-server messaging | Socket.IO Redis adapter | Broadcasts room events across API processes |
| Validation | Zod | Shared backend validation for REST and socket input |
| File handling | Multer | Bounded multipart uploads in memory; data stored with message documents |
| Browser gateway | Nginx | Serves compiled React assets and proxies HTTP/WebSocket requests to API instances |
| Deployment | Docker / Compose | Reproducible service topology and persistent database volumes |
| Testing | Node.js test runner | Unit and live service integration checks |

React was selected from the React/Angular alternatives presented in the video. The implementation uses bcrypt with cost factor 12 (instead of the video’s illustrated 10), cookie-carried JWTs, and cursor pagination rather than offset pagination. The application uses original branding and interface design, rather than copying the look of a commercial messenger.

### How the project follows the video brief

| Video sequence | Project implementation |
| --- | --- |
| 0:18–0:22 | React, Node.js, Express and Socket.IO |
| 0:23–0:25 | Live typing status, online presence and read checks |
| 0:26–0:27 | JWT login and bcrypt password hashing |
| 0:28–0:30 | Group administrator/member permissions |
| 0:31–0:34 | PostgreSQL identity/groups, MongoDB history and pagination |
| 0:35–0:36 | Image previews and document uploads |
| 0:37–0:39 | Redis cross-server adapter and Docker deployment |

Action tracking, the persisted browser outbox and the distinctive responsive UI are enhancements to the video's core concept.

## Architecture

```mermaid
flowchart LR
    A["React client A"] <-->|"HTTP + WebSocket"| W["Nginx gateway"]
    B["React client B"] <-->|"HTTP + WebSocket"| W
    W <-->|"REST + Socket.IO"| N1["Node / Express API A"]
    W <-->|"REST + Socket.IO"| N2["Optional API B"]
    N1 <--> P[("PostgreSQL: users & membership")]
    N2 <--> P
    N1 <--> M[("MongoDB: messages, files & receipts")]
    N2 <--> M
    N1 <-->|"Pub/Sub, cache, leases"| R[("Redis")]
    N2 <-->|"Pub/Sub, cache, leases"| R
```

By default Compose starts one API instance. The second instance illustrates the supported scaling option.

### Message life cycle

```mermaid
sequenceDiagram
    participant A as Sender
    participant S as API instance A
    participant P as PostgreSQL
    participant M as MongoDB
    participant R as Redis / Socket.IO
    participant B as Recipient

    A->>S: message:send (clientId, conversationId, text)
    S->>P: Confirm valid membership
    S->>M: Insert or retrieve existing message by clientId
    S->>R: Publish message:new to current members' private rooms
    S-->>A: Acknowledge persisted message
    R-->>B: Receive message:new (even on another API instance)
    B->>S: POST receipts (delivered / read)
    S->>P: Confirm membership
    S->>M: Add recipient ID to receipt arrays
    S->>R: Publish message:updated
    R-->>A: Display updated check marks
```

- **Queued:** a text/action exists in the browser outbox; server acknowledgement is pending.
- **Sent (one check):** a message record exists in MongoDB.
- **Delivered (two checks):** at least one recipient client acknowledged the message.
- **Read (blue checks):** at least one recipient opened the active conversation while the page was visible and focused. Groups display the number of readers. This is not a guarantee of human attention.
- **Retry:** the same client UUID is sent again. The database uniqueness constraint prevents a duplicate record, and the UI merges repeated events by server message ID.

## Run on macOS with Docker

You do not need to install Node.js, PostgreSQL, MongoDB, Redis or Nginx individually to use the Docker deployment.

### 1. Install and start Docker Desktop

Download the Mac version from [Docker's official Mac installation page](https://docs.docker.com/desktop/setup/install/mac-install/). Use **About This Mac** to determine your chipset, or run:

```bash
uname -m
```

- `arm64`: choose Apple silicon (M-series).
- `x86_64`: choose Intel.

Open the downloaded disk image, drag Docker into Applications, open Docker Desktop and complete its first-run setup. Check that the engine is running:

```bash
docker --version
docker compose version
docker info
```

Use a supported macOS version. This stack needs several services; allocate approximately 4 GB of Docker memory (more if available) and enough disk space for downloaded images and database data.

### 2. Unzip the project

Double-click the archive in Finder and locate the extracted **RelayDesk** folder. In Terminal:

```bash
cd ~/Downloads/RelayDesk
ls -a
```

If you extracted it somewhere else, replace the path. You should see `compose.yaml`, `api/`, `web/`, and `README.md`.

### 3. Generate local environment secrets

```bash
bash scripts/setup-env.sh
```

This creates an ignored `.env` file with independently generated hexadecimal credentials. The script does not overwrite existing credentials. Avoid committing `.env` to GitHub. Verify the Compose configuration without displaying credentials:

```bash
docker compose config --quiet
```

### 4. Download the database images and build the application images

```bash
docker compose pull postgres mongo redis
docker compose build --pull
```

The first command downloads the official service images for your Mac's architecture. The build downloads Node and Nginx base images, installs the locked npm dependencies and compiles React. It creates the local images:

```text
relaydesk-api:local
relaydesk-web:local
```

The ZIP includes source code and Dockerfiles rather than prebuilt container layers or an already-published registry image. This keeps it portable between Apple silicon and Intel Macs. On a new machine, local build is the normal installation path.

### 5. Start services

```bash
docker compose up -d
docker compose ps
```

The first launch may take some time while databases initialise. Wait until the API and databases are healthy. If a service does not start:

```bash
docker compose logs -f api
```

Check the HTTP health endpoint:

```bash
curl http://localhost:3000/api/health
```

Expected response: `{"status":"ok"}`.

### 6. Open RelayDesk

Open **http://localhost:3000** in your browser. The service is bound to the local machine by default; it is not publicly exposed.

You can create your own account directly from the registration screen, or seed sample accounts for a fast demonstration.

### 7. Optional: seed demo accounts

```bash
docker compose exec api npm run seed
```

This adds three sample users and conversations, including an open and resolved action. It is safe to rerun on an ordinary demo database but should not be used on a real deployment.

| Email address | Password | Role in sample group |
| --- | --- | --- |
| alex@relaydesk.test | RelayDeskDemo123! | Admin |
| jordan@relaydesk.test | RelayDeskDemo123! | Member |
| sam@relaydesk.test | RelayDeskDemo123! | Member |

Use separate browser profiles or an ordinary window and an incognito/private window to sign in as different users. Two tabs in the same profile share the same session cookie.

### 8. Stop, restart or reset

```bash
docker compose stop       # Stop; retain data and containers
docker compose start      # Start previously stopped containers
docker compose down       # Remove containers and network; retain database volumes
docker compose up -d      # Recreate containers from images
```

After code changes, rebuild:

```bash
docker compose up -d --build
```

**Destructive reset:** only if you explicitly want to delete all users, messages, files and groups:

```bash
docker compose down -v
```

Never use this command on data you want to keep. Existing PostgreSQL volume credentials must match your `.env`; changing secrets does not reset a database password.

### Optional: move already-built images to another machine

For a compatible CPU architecture, export the two local images from a machine that has built them:

```bash
docker save -o relaydesk-images.tar relaydesk-api:local relaydesk-web:local
```

On the destination Mac, copy the TAR and the source project folder, then:

```bash
docker load -i relaydesk-images.tar
cd ~/Downloads/RelayDesk
bash scripts/setup-env.sh
docker compose pull postgres mongo redis
docker compose up -d --no-build
```

Alternatively, publish versions to a registry you own, then pull the images under your repository tags. Building on the target Mac avoids cross-architecture compatibility issues; this project has not been published to a Docker registry.

### Troubleshooting

| Symptom | What to check |
| --- | --- |
| Cannot connect to the Docker daemon | Open Docker Desktop; run `docker info` |
| Port 3000 already in use | Stop the competing service; retain the configured origin or adjust both origin and port together |
| Missing environment variable | Run `bash scripts/setup-env.sh` from the ZIP folder |
| API unhealthy | Check `docker compose logs api postgres mongo redis` and wait for initialisation |
| Browser has no demo accounts | Run the explicit seed command after API health succeeds |
| Both windows show same account | Use separate private/browser profiles |
| No live updates | Verify the API is healthy and WebSocket requests are not blocked by a proxy |
| Old data after rebuild | Expected; named volumes preserve PostgreSQL and MongoDB |
| Apple silicon image error | Update Docker Desktop; build locally instead of loading an incompatible exported image |

## Try the demo

1. Seed the sample data and sign in as Alex.
2. Open Jordan in a separate private browser window. Select **Product & engineering** in both.
3. Send a message from Alex. Jordan receives it without refreshing; when Jordan focuses the conversation the sender sees read checks.
4. Type without sending and observe the typing indicator from the other account.
5. Turn on **Message as action**, type a concrete task, then send it. Resolve the item from Jordan's session. Observe the resolution attribution and disappearance from the open-action list.
6. Attach an image or PDF. The other member can preview supported raster images, download a document and see filename/size.
7. Open the group details. As Alex, add or manage a member; as Jordan, member-management controls are unavailable. The integration test verifies the server-side 403 as well, so hiding a button is not the authorization mechanism.
8. To demonstrate retry behavior, stop only the API and wait for the offline banner, enqueue a text message, then restart it:

   ```bash
   docker compose stop api
   # Type and send a text message while the existing browser page shows offline
   docker compose start api
   ```

   The client reconnects, submits the queued message and clears it after acknowledgement. Test this in an already-open page; fetching or reloading an unauthenticated page while the backend is offline cannot load the workspace.

## Project structure

```text
RelayDesk/
├── README.md
├── compose.yaml
├── .env.example
├── .gitignore
├── .github/
│   └── workflows/
│       └── ci.yml
├── scripts/
│   ├── setup-env.sh
│   └── browser-smoke.py
├── docs/
│   ├── API.md
│   ├── INTELLIGENCE.md
│   ├── INTERVIEW_GUIDE.md
│   ├── TESTING.md
│   ├── sign-in.png
│   ├── mobile.png
│   └── workspace.png
├── api/
│   ├── Dockerfile
│   ├── .dockerignore
│   ├── package.json
│   ├── package-lock.json
│   ├── db/
│   │   └── schema.sql
│   ├── src/
│   │   ├── server.js
│   │   ├── config.js
│   │   ├── db.js
│   │   ├── auth.js
│   │   ├── errors.js
│   │   ├── validation.js
│   │   ├── realtime.js
│   │   ├── intelligence/  # classifier, provider, worker, review, memory
│   │   ├── seed.js
│   │   ├── routes/
│   │   │   ├── auth.js
│   │   │   ├── chat.js
│   │   │   └── intelligence.js
│   │   └── services/
│   │       ├── conversations.js
│   │       ├── messages.js
│   │       ├── files.js
│   │       └── presence.js
│   └── test/
│       ├── unit.test.js
│       ├── integration.test.js
│       ├── intelligence.test.js
│       ├── intelligence.integration.test.js
│       └── ollama-live.test.js
└── web/
    ├── Dockerfile
    ├── .dockerignore
    ├── nginx.conf
    ├── index.html
    ├── vite.config.js
    ├── package.json
    ├── package-lock.json
    └── src/
        ├── main.jsx
        ├── Workspace.jsx
        ├── components/
        │   ├── Avatar.jsx
        │   ├── Message.jsx
        │   ├── NewConversation.jsx
        │   └── MemberPanel.jsx
        ├── api.js
        ├── model.js
        ├── model.test.js
        ├── useOutbox.js
        └── styles.css
```

- `routes/`: translates validated HTTP requests into service calls.
- `services/`: data operations and domain rules independent of the UI.
- `realtime.js`: socket authentication, message acknowledgements, presence and event distribution.
- `db/schema.sql`: SQL constraints and indexes; applied on server startup using an advisory lock.
- `useOutbox.js`: local queue, reconnect/timeout retry and stable client message IDs.
- `Workspace.jsx`: conversation list, timeline, composer and live state orchestration.
- `components/`: reusable avatars, message display, directory dialog and group/action panel.
- `model.js`: small, testable presentation and message-merge functions.

## Data model

### PostgreSQL

```mermaid
erDiagram
    USERS ||--o{ MEMBERSHIPS : belongs_to
    CONVERSATIONS ||--o{ MEMBERSHIPS : contains
    USERS {
        uuid id PK
        varchar name
        varchar email UK
        text password_hash
        timestamptz created_at
    }
    CONVERSATIONS {
        uuid id PK
        text kind
        varchar name
        text direct_key UK
        timestamptz created_at
    }
    MEMBERSHIPS {
        uuid conversation_id PK, FK
        uuid user_id PK, FK
        text role
        timestamptz joined_at
    }
```

Direct messages and groups use the same conversation abstraction. The sorted pair of user IDs is unique for direct chats. Group permissions are conversation-specific: the creator starts as an admin; an admin can manage other members. Administrators cannot remove or demote themselves, ensuring at least one admin remains under normal API operations. SQL role management and group creation use transactions.

### MongoDB

Example message (illustrative, simplified):

```json
{
  "_id": "676000000000000000000001",
  "conversationId": "c0bb8e2d-df3f-4efb-925c-354f60da2f10",
  "senderId": "d08951b4-9c60-410b-8780-1f30748e3837",
  "senderName": "Alex Morgan",
  "clientId": "f40b96c2-a64e-4e31-b215-f97c55ea9d5a",
  "kind": "action",
  "text": "Review the mobile layout",
  "createdAt": "2026-01-01T10:00:00.000Z",
  "deliveredBy": [],
  "readBy": [],
  "action": { "status": "open" }
}
```

A file message adds attachment metadata and a bounded binary buffer. History responses and live events omit the binary payload; downloads go through an authorized endpoint. The indexes on `(conversationId, _id)` and `(conversationId, senderId, clientId)` support pagination and idempotent retry respectively. MongoDB ObjectIds provide a stable pagination order; they are not a cross-server global sequence.

### Redis

- `presence:<userId>`: sorted set of socket IDs with expiry timestamps, refreshed every 15 seconds; leases expire after roughly 45 seconds.
- `directory:<query>`: cached public directory results for 15 seconds; empty queries go to PostgreSQL.
- `auth-limit:<IP>`: 60-second fixed-window authentication attempt counter.
- Redis adapter Pub/Sub channels: cross-instance Socket.IO distribution. Redis is ephemeral: no chat data depends on Redis for durable storage.

## API and real-time events

REST endpoints are served under `/api`; WebSocket connections use `/socket.io/`. Browser requests are same-origin. See [docs/API.md](docs/API.md) for request bodies, responses, socket contracts and access control.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | /api/health | Data-store health |
| POST | /api/auth/register, /api/auth/login | Account and session |
| GET / POST | /api/auth/me, /api/auth/logout | Session check and log out |
| GET | /api/users?q= | Find teammates |
| GET / POST | /api/conversations, /api/conversations/direct, /api/conversations/group | Discover and create chats |
| GET / PATCH | /api/conversations/:id | Details / admin rename |
| PUT / DELETE | /api/conversations/:id/members[/:userId] | Admin membership and roles |
| GET / POST | /api/conversations/:id/messages | History and optional HTTP send |
| POST | /api/conversations/:id/files | Upload file and create message |
| GET | /api/conversations/:id/messages/:messageId/file | Authenticated download / image preview |
| POST | /api/conversations/:id/receipts | Delivered/read acknowledgements |
| GET / POST | /api/conversations/:id/actions, /api/conversations/:id/actions/:messageId/resolve | Open action list and resolution |
| POST | /api/presence | Online snapshot |

The UI sends text/action messages through `message:send` with an acknowledgement; REST is available for alternative clients. Events include `message:new`, `message:updated`, `typing:update`, `presence:changed` and `conversation:changed`. Broadcasts go through private per-user rooms for message content, not a public global message channel.

## Tests and quality checks

Run the API unit tests and live-service integration suite from the running Compose stack:

```bash
docker compose exec api npm test
docker compose exec api npm run test:integration
```

The integration tests (chat and intelligence) create isolated test users and conversations; run it on a disposable development database. It covers registration/login, unauthorized reads, live socket message delivery, idempotent duplicates, presence/typing, read receipts, pagination, group RBAC, action resolution, authorized downloads, and denied file access.

For frontend model tests and a production build (requires local Node.js 22+ if run outside Docker):

```bash
cd web
npm ci
npm test
npm run build
cd ..
```

See [docs/TESTING.md](docs/TESTING.md) for verification details and manual browser checks. GitHub Actions configuration is included to run unit, build and service integration tests when the project is pushed to a GitHub repository.

## Scaling demonstration

```bash
docker compose up -d --scale api=2
docker compose ps
```

The Nginx upstream uses Docker DNS resolution and can route requests among API replicas. The client uses WebSocket-only transport, so it avoids the multi-request sticky-session requirement of HTTP long-polling. Redis distributes socket events to clients connected to other API processes. All replicas share PostgreSQL, MongoDB and Redis; attachment bytes are in MongoDB so file downloads are not tied to a specific API container.

This is a local demonstration of horizontal API replication, not a benchmark, high-availability deployment or proof of internet-scale capacity. Run `docker compose up -d --scale api=1` to return to the default topology.

## Design decisions and limitations

- **Polyglot persistence is deliberate.** SQL provides constraints and transactional relationships. MongoDB accommodates heterogeneous message documents. Both would be possible in PostgreSQL alone; the additional services demonstrate the architecture from the brief, not an unavoidable requirement. There is no distributed transaction spanning SQL membership and Mongo message writes. Authorization is checked before writes and fanout, but simultaneous membership changes may race an in-flight operation.
- **Delivery semantics:** repeated socket events are possible; database inserts are idempotent. Acknowledgement confirms persistence and an attempted broadcast, not guaranteed receipt by every device. Pub/Sub does not retain missed events. The active conversation is refreshed after reconnect; older gaps can be loaded via pagination. Non-active histories are fetched when opened. There is no exactly-once claim or durable server-side event outbox.
- **Session security:** JWT is signed, not encrypted. Passwords are bcrypt-hashed, request payloads validated, membership checked server-side, queries parameterized and files served through membership checks. Login attempts are limited by IP. Logout clears the cookie; a copied JWT is valid until expiry, so production would require session revocation and shorter/refreshable sessions.
- **Local app, not an end-to-end encrypted messenger:** messages are readable by the database operator; Compose serves HTTP on localhost. Use TLS, Secure cookies, authenticated private databases, hardened secrets, access controls and monitoring before any public deployment.
- **Uploads:** up to 8 MiB; raster preview signatures are checked and documents are download-only, but there is no malware scanning or full document parsing. Binary data shares a MongoDB document for a simple portable demo; object storage, signed access URLs and scanning are better at scale.
- **Outbox:** queued text/action content is stored in browser localStorage by account, unencrypted, until delivered/discarded. It is suitable for local demonstration, not sensitive content. It is per-browser; parallel tabs can race safely at insertion, but do not synchronize their queues. Attachments require a connection; a failed current upload can be retried while the file remains selected.
- **Operational limits:** group size 50, history page size up to 50, directory result limit 100, open action list up to 50. There is no external push notification (the new reminder inbox works while the app is open), audio/video calling, content moderation, email verification, comprehensive full-text indexing, backups or multi-region failover.
- **Data visibility:** registered users may search a public teammate directory and query presence; group members can access existing conversation history on joining. A removed user cannot request new history or files, but previously downloaded or displayed content cannot be revoked remotely.
- **Future improvements:** durable event outbox/consumer replay, per-message sequence numbers, stronger offline synchronization, file object storage, scoped presence, security review, load tests and observability dashboards.

## Recruiter walkthrough

**30-second introduction:**

> RelayDesk is a real-time collaboration app with direct and group messaging. I separated relational identity and permission data from document-based chat history, used Socket.IO with Redis for cross-instance delivery, and implemented a browser outbox with stable client IDs so message retries do not duplicate database records. Its action-item workflow makes collaboration more useful than just sending text. The services are orchestrated using Docker Compose, with automated tests for membership authorization, retries and live delivery.

**3-minute technical demonstration:** show two user sessions, send a message, observe typing and receipts, resolve an action, demonstrate admin/member permissions, then show the Redis adapter and unique MongoDB index. Discuss the real limitations rather than claiming production readiness.

See [docs/INTERVIEW_GUIDE.md](docs/INTERVIEW_GUIDE.md) for questions, answers and a proposed CV entry, and [docs/INTELLIGENCE.md](docs/INTELLIGENCE.md) for the v2 AI workflows. Only make claims that you can explain and demonstrate yourself.

## References

- [Docker Desktop for macOS](https://docs.docker.com/desktop/setup/install/mac-install/)
- [Docker Compose pull](https://docs.docker.com/reference/cli/docker/compose/pull/)
- [Socket.IO Redis adapter](https://socket.io/docs/v4/redis-adapter/)
- [Socket.IO multiple nodes](https://socket.io/docs/v4/using-multiple-nodes/)
- [React](https://react.dev/), [Express](https://expressjs.com/), [PostgreSQL](https://www.postgresql.org/docs/), [MongoDB](https://www.mongodb.com/docs/), [Redis](https://redis.io/docs/latest/)
