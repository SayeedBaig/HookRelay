# HookRelay System Architecture

## Overview

HookRelay follows a decoupled client-server architecture:
- **Frontend (`client/`)**: React 18 Single Page Application (SPA) bundled with Vite and styled with Tailwind CSS.
- **Backend (`server/`)**: Express.js REST API + raw-body webhook ingestion endpoint + persistent MongoDB-backed retry worker.
- **Database**: MongoDB storing `users`, `sources`, `destinations`, `events`, and `deliveries`.

---

## Request & Webhook Lifecycle

### 1. Control Plane (Authenticated REST API)
All management and monitoring endpoints (`/api/sources`, `/api/destinations`, `/api/events`, `/api/deliveries`, `/api/stats`, `/api/auth/me`) require a valid `Authorization: Bearer <token>` JWT header verified by `server/middleware/auth.js`. Every query scopes records by `req.userId` to enforce strict tenant isolation.

### 2. Webhook Ingestion (`POST /api/webhooks/ingest/:slug`)
1. `server/app.js` mounts `/api/webhooks` **before** `express.json()` and uses `express.raw({ type: 'application/json', limit: '1mb' })` so HMAC verification runs on the exact wire bytes.
2. `webhookController.js` looks up the active `Source` by `:slug` (selecting `+incomingSecret`).
3. `utils/hmac.js` verifies `X-HookRelay-Signature` (`sha256=<hex>`) using `crypto.timingSafeEqual`.
4. The raw body is parsed as a JSON object and persisted in `Event` (`rawBody`, `payload`, sanitized `headers`, `eventType`, `receivedAt`).
5. Active `Destination` records for that source are queried:
   - If none exist, the event is marked `no_destinations` and `202 Accepted` is returned.
   - Otherwise, a `Delivery` document is created per active destination (enforcing unique `(eventId, destinationId)`), and initial delivery attempts are executed.

### 3. Outbound Delivery & SSRF Protection (`services/deliveryService.js`)
Before every outbound `fetch` call:
1. `utils/ssrf.js` validates the destination URL (`http:` or `https:` only) and resolves DNS (`lookup`) to ensure the target IP is not loopback, private, link-local, multicast, or reserved (IPv4 & IPv6).
2. The custom `lookup` function is passed into `fetch` / HTTP request options to prevent DNS-rebinding TOCTOU attacks, and `redirect: 'manual'` prevents redirect-based SSRF.
3. Payload is signed with the destination's `outgoingSecret` (`X-HookRelay-Signature: sha256=<hex>`) and sent with a configurable timeout (`DELIVERY_TIMEOUT_MS`, default `5000ms`).
4. Each attempt is appended to `Delivery.attempts` with `attemptNumber`, `kind` (`initial`, `retry`, `manual_replay`), `status`, `httpStatus`, `durationMs`, `responseBodySnippet`, and `errorMessage`.

### 4. Persistent Retry Worker (`services/deliveryWorker.js`)
- Started automatically in `server.js` alongside the HTTP server.
- Polls MongoDB every `WORKER_POLL_INTERVAL_MS` (default `5000ms`) for deliveries where `status: 'pending'` and `nextAttemptAt <= now` (and `attemptCount < maxAttempts`).
- Uses atomic `findOneAndUpdate` locking (`lockedAt`, `lockedBy`) so multiple workers cannot claim the same job simultaneously.
- Recovers stale locks older than `WORKER_LOCK_TIMEOUT_MS` (default `60000ms`) left behind by crashed processes.
- Computes exponential backoff between `RETRY_BASE_DELAY_MS` (`10000ms`) and `RETRY_MAX_DELAY_MS` (`300000ms`), stopping after `MAX_DELIVERY_ATTEMPTS = 3`.

### 5. Manual Replay (`services/replayService.js`)
- `POST /api/events/:id/replay` atomically claims all `failed` deliveries for an event and executes `manual_replay` attempts (without touching `succeeded`, `pending`, or `processing` deliveries).
- `POST /api/deliveries/:id/replay` atomically claims and replays a single `failed` delivery.
