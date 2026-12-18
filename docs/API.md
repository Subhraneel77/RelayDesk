# RelayDesk API reference

The browser gateway exposes `http://localhost:3000/api`. All routes except health, register, login and logout require a valid session cookie. The cookie is set by the login/register response, not read from JavaScript. Errors have the form `{"error":"Description"}` with an HTTP status.

## Authentication

| Method | Route | Body | Response |
| --- | --- | --- | --- |
| GET | /health | — | 200 status ok or 503 |
| POST | /auth/register | name, email, password | 201 { user } and session cookie |
| POST | /auth/login | email, password | 200 { user } and session cookie |
| GET | /auth/me | — | 200 { user } |
| POST | /auth/logout | — | 204, clear session cookie |

Validation: name 2–60 characters; password 8+ characters and at most 72 bytes; valid email. Incorrect credentials return 401; duplicate email returns 409. Unsafe same-origin browser requests must match the configured application origin.

## Conversations, directory and permissions

| Method | Route | Request / response |
| --- | --- | --- |
| GET | /users?q= | optional name query; { users: [{id,name}] } |
| POST | /presence | { ids: [user UUIDs] }; { online: [user UUIDs] } |
| GET | /conversations | { conversations: [...] }, latest message + memberships |
| POST | /conversations/direct | { userId }; 201 { conversation } (reuses existing pair) |
| POST | /conversations/group | { name, memberIds: [...] }; 201 { conversation } |
| GET | /conversations/:id | { conversation } |
| PATCH | /conversations/:id | { name }; group admin only |
| PUT | /conversations/:id/members | { userId, role: "member" or "admin" }; group admin only, inserts or changes membership |
| DELETE | /conversations/:id/members/:userId | 204; group admin only, cannot modify self |

Direct conversations are accessible only to their two members. Groups use per-conversation roles, not a global admin claim inside the JWT. A non-member receives HTTP 403. The creator is admin, and admins manage other users. Maximum 50 group members.

## Messages

`GET /conversations/:id/messages?limit=30&before=<cursor>` returns:

```json
{
  "items": [],
  "nextCursor": null
}
```

Items are in ascending ObjectId order within the page. A non-null cursor can fetch the next older page. Page size 1–50. The cursor is the oldest returned MongoDB message ID; queries select IDs less than it for the same conversation.

`POST /conversations/:id/messages` returns 201 with `{ message }`. Example body:

```json
{
  "clientId": "8452aa3a-12f4-4f4f-940c-7fbe263b21ba",
  "text": "Can you check the build?",
  "kind": "action"
}
```

Kind is text or action; 1–4000 trimmed characters; UUID client ID. Use a new client ID for a new message and reuse the same client ID for a retry. The server will return the original persisted message if the key already exists, even if a retry changes the body. Public messages contain id, conversationId, senderId, senderName, clientId, text, kind, createdAt, deliveredBy, readBy, and optional action/attachment fields.

`POST /conversations/:id/files`: multipart form with exactly one `file`, a UUID `clientId` and optional text. Supported file extensions: PNG, JPG, JPEG, GIF, WEBP, PDF, TXT, MD, CSV, DOCX, XLSX, PPTX. Limit 8 MiB. Server validates raster headers for inline previews. Returns 201 with a file message and metadata.

`GET /conversations/:id/messages/:messageId/file`: authenticated binary download. Add `?inline=1` to display an approved raster image. All other uploads are served as attachments.

`POST /conversations/:id/receipts`:

```json
{"ids":["676000000000000000000001"],"state":"read"}
```

Up to 50 IDs, state delivered or read. Receipts on one's own messages are ignored; read implies delivered. Returns `{updated: <count>}` and broadcasts updated messages.

## Action items

- `GET /conversations/:id/actions`: list up to 50 open actions, newest first.
- `POST /conversations/:id/actions/:messageId/resolve`: any current member can resolve the action. Stores resolving user ID, name and timestamp. Returns `{message}`. A concurrent second resolution returns the existing resolved state instead of overwriting it.

## WebSocket event contract

Connect to `/socket.io/` with Socket.IO using WebSocket-only transport and the same login cookie. A missing/invalid session is rejected. JWT expiry disconnects the socket. Each socket automatically joins only its authenticated user room.

### Client -> server

| Event | Payload | Acknowledgement |
| --- | --- | --- |
| message:send | {conversationId, clientId, text, kind} | {ok:true,message} or {ok:false,error,retryable?} |
| typing:set | {conversationId, typing:boolean} | No acknowledgement; transient and throttled |

The UI sends text/action messages over the socket. Files and receipt updates use HTTP to avoid embedding uploads in live events. The server checks group membership before messaging and typing.

### Server -> client

| Event | Payload |
| --- | --- |
| message:new | Public message object, excluding attachment bytes |
| message:updated | Public message (receipt or action state update) |
| typing:update | {conversationId, userId, typing} |
| presence:changed | {userId}; clients refresh presence snapshot |
| conversation:changed | {conversationId}; clients refresh conversation list |

## Example curl session

From a running local stack:

```bash
curl -c cookies.txt -H 'Content-Type: application/json' \
  -d '{"email":"alex@relaydesk.test","password":"RelayDeskDemo123!"}' \
  http://localhost:3000/api/auth/login

curl -b cookies.txt http://localhost:3000/api/conversations
curl -b cookies.txt http://localhost:3000/api/users
rm cookies.txt
```

These example credentials require explicit demo seeding. Never commit session cookie files.

## Intelligence API (v2)

See [Intelligence API](INTELLIGENCE.md#intelligence-endpoints) for request bodies, authorization, revision checks, source IDs, reminders and live events.
