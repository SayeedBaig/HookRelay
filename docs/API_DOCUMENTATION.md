# HookRelay API Documentation

Base URL (local development): `http://localhost:5000/api`

Protected endpoints require:
```http
Authorization: Bearer <jwt_token>
```

---

## 1. Health

### `GET /api/health`
Returns server health status.
- **Response (`200 OK`)**: `{ "status": "ok" }`

---

## 2. Authentication (`/api/auth`)

Rate-limited to 50 requests per 15 minutes per IP.

### `POST /api/auth/register`
- **Body**: `{ "name": "Alex Morgan", "email": "alex@example.com", "password": "Password123!" }` (minimum password length: 8)
- **Response (`201 Created`)**: `{ "token": "<jwt>", "user": { "id", "email", "name" } }`

### `POST /api/auth/login`
- **Body**: `{ "email": "alex@example.com", "password": "Password123!" }`
- **Response (`200 OK`)**: `{ "token": "<jwt>", "user": { "id", "email", "name" } }`

### `GET /api/auth/me` *(Protected)*
- **Response (`200 OK`)**: `{ "user": { "id", "email", "name" } }`

---

## 3. Sources (`/api/sources`) *(Protected)*

### `GET /api/sources`
Lists all sources owned by the authenticated user.
- **Response (`200 OK`)**: `{ "sources": [ { "id", "name", "description", "slug", "ingestPath", "isActive", "secretConfigured", "createdAt", "updatedAt" } ] }`

### `POST /api/sources`
Creates a new webhook source and returns its one-time `incomingSecret`.
- **Body**: `{ "name": "Stripe Billing", "description": "Optional", "isActive": true }`
- **Response (`201 Created`)**: `{ "source": { ... }, "incomingSecret": "whsec_..." }`

### `GET /api/sources/:id`
Returns a single source by ID.

### `PATCH /api/sources/:id`
Updates `name`, `description`, and/or `isActive`.

### `POST /api/sources/:id/rotate-secret`
Generates a new `incomingSecret` and invalidates the previous one.
- **Response (`200 OK`)**: `{ "source": { ... }, "incomingSecret": "whsec_..." }`

### `DELETE /api/sources/:id`
Deletes the source and cascades deletion to its destinations, events, and deliveries.
- **Response (`200 OK`)**: `{ "message": "Source deleted" }`

---

## 4. Destinations (`/api/destinations`) *(Protected)*

### `GET /api/destinations`
Optional query param: `?sourceId=<id>`.
- **Response (`200 OK`)**: `{ "destinations": [ { "id", "sourceId", "name", "url", "isActive", "secretConfigured", "createdAt", "updatedAt" } ] }`

### `POST /api/destinations`
Creates a destination under a source and returns its one-time `outgoingSecret`. Validates `url` (`http:` / `https:`) against SSRF rules.
- **Body**: `{ "sourceId": "...", "name": "Billing Worker", "url": "https://api.example.com/webhooks", "isActive": true }`
- **Response (`201 Created`)**: `{ "destination": { ... }, "outgoingSecret": "whsec_..." }`

### `GET /api/destinations/:id`
Returns a single destination by ID.

### `PATCH /api/destinations/:id`
Updates `name`, `url`, and/or `isActive`.

### `POST /api/destinations/:id/rotate-secret`
Rotates the destination's `outgoingSecret` and returns the new secret once.

### `DELETE /api/destinations/:id`
Deletes the destination (`200 OK`: `{ "message": "Destination deleted" }`).

---

## 5. Webhook Ingestion (`/api/webhooks`)

### `POST /api/webhooks/ingest/:slug`
Public endpoint for external webhook providers.
- **Headers**:
  - `Content-Type: application/json`
  - `X-HookRelay-Signature: sha256=<hmac_sha256_hex>` (computed over exact raw request body using `incomingSecret`)
  - `X-HookRelay-Event: <event_type>` *(optional)*
- **Response (`202 Accepted`)**:
  ```json
  {
    "event": {
      "id": "...",
      "sourceId": "...",
      "eventType": "order.created",
      "status": "delivered",
      "destinationCount": 1,
      "deliveryCount": 1,
      "receivedAt": "2026-12-19T16:32:31.599Z"
    }
  }
  ```

---

## 6. Events (`/api/events`) *(Protected)*

### `GET /api/events`
Query params: `page`, `limit`, `sourceId`, `status` (`received | no_destinations | processing | delivered | partial_failure | failed`), `from`, `to`, `search`.
- **Response (`200 OK`)**: `{ "events": [...], "pagination": { "page", "limit", "total", "totalPages" } }`

### `GET /api/events/:id`
Returns the event (`payload`, `headers`, `status`, `source`) and its `deliveries` (including full `attempts` history).

### `POST /api/events/:id/replay`
Atomically claims and replays all currently `failed` deliveries for the event.

---

## 7. Deliveries (`/api/deliveries`) *(Protected)*

### `GET /api/deliveries`
Query params: `page`, `limit`, `status` (`pending | processing | succeeded | failed`), `eventId`, `destinationId`, `sourceId`.
- **Response (`200 OK`)**: `{ "deliveries": [...], "pagination": { "page", "limit", "total", "totalPages" } }`

### `POST /api/deliveries/:id/replay`
Atomically claims and replays a single `failed` delivery.

---

## 8. Dashboard Statistics (`/api/stats`) *(Protected)*

### `GET /api/stats`
Returns aggregated event counts, delivery counts, `successRate`, resource counts (`sources`, `destinations`), and the 5 most recent `recentEvents`.
