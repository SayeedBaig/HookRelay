# HookRelay — Webhook Delivery, Monitoring & Replay Platform

HookRelay is a full-stack webhook ingestion, routing, delivery, and replay platform built with Node.js, Express, MongoDB, and React. It enables developers to receive webhooks from external providers, verify incoming HMAC-SHA256 signatures, fan out signed payloads to multiple destinations with SSRF protection, retry failed deliveries with exponential backoff, and inspect or manually replay events from a SaaS dashboard.

---

## Problem Statement

Modern applications rely heavily on asynchronous webhooks from payment gateways, CI/CD pipelines, and SaaS providers. When receiving or forwarding webhooks directly, teams frequently encounter:
- Unverified payloads or inconsistent signature validation across endpoints.
- Lost events when downstream services experience transient downtime or timeouts.
- Lack of visibility into payload contents, HTTP status codes, and delivery attempt history.
- Difficulty replaying failed webhook deliveries without asking the upstream provider to resend.

## Objectives

- Provide a centralized, authenticated control plane for managing webhook **Sources** and **Destinations**.
- Verify incoming webhooks against exact raw request bytes using HMAC-SHA256 (`X-HookRelay-Signature`).
- Protect outbound delivery against Server-Side Request Forgery (SSRF) by blocking private, loopback, and link-local IP ranges.
- Persist every event and delivery attempt in MongoDB with automatic exponential-backoff retries and one-click manual replay.
- Deliver a clean, responsive React dashboard for real-time monitoring and troubleshooting.

---

## Key Features

- **JWT Authentication**: User registration, login, session hydration (`/api/auth/me`), and rate-limited auth endpoints (`50` requests per 15 minutes).
- **Webhook Sources**: Unique ingest URLs (`/api/webhooks/ingest/:slug`), one-time incoming signing secret reveal on creation/rotation, activation toggles, and cascade deletion.
- **Webhook Destinations**: Multiple target URLs per source, URL & SSRF validation, one-time outgoing signing secret reveal, secret rotation, and edit/toggle/delete controls.
- **Raw-Body HMAC Verification & Outgoing Signing**: Verifies `X-HookRelay-Signature` (`sha256=<hex>`) over exact wire bytes on ingestion, and signs outbound deliveries with the destination's outgoing secret.
- **Persistent Retry Worker**: MongoDB-backed polling worker (`WORKER_POLL_INTERVAL_MS`) with atomic job claiming, stale-lock recovery, and up to `3` automatic delivery attempts using capped exponential backoff.
- **Manual Replay**: Replay all failed deliveries for an event (`POST /api/events/:id/replay`) or an individual failed delivery (`POST /api/deliveries/:id/replay`).
- **Monitoring Dashboard**: Live KPIs, Recharts event-status and delivery-outcome charts, paginated event/delivery tables with search and filters, JSON payload & headers viewer, and attempt history timeline.

---

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 18, Vite 5, Tailwind CSS 3, React Router, Axios, Recharts, Lucide React |
| **Backend** | Node.js (ESM), Express 4, Mongoose 7, JSON Web Tokens (`jsonwebtoken`), `bcryptjs`, Helmet, CORS, `express-rate-limit` |
| **Database** | MongoDB (local or MongoDB Atlas) |
| **Testing** | Jest 29 (`--experimental-vm-modules`), Supertest 6 |

---

## System Architecture

```text
  External Provider                    HookRelay Backend (Express :5000)                  Target Services
  =================                    =================================                  ===============
  POST /api/webhooks/ingest/:slug  --> [Raw Body + HMAC-SHA256 Verify]
                                                   |
                                            Persist Event (MongoDB)
                                                   |
                                       Create Delivery per Active Destination
                                                   |
                                       [SSRF Check + Outgoing HMAC Sign] --------------> HTTPS Destination A
                                                   |                                     HTTPS Destination B
                                       On Failure: Schedule Retry (nextAttemptAt)
                                                   |
                                       [Background Delivery Worker] -------------------> Retry (up to 3x)

  React Dashboard (Vite :5173) <---> /api/* (JWT Auth) <---> REST API + Stats + Manual Replay
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for detailed component and worker lifecycle documentation.

---

## Project Folder Structure

```text
HookRelay/
├── .gitignore
├── README.md
├── docs/
│   ├── API_DOCUMENTATION.md
│   ├── ARCHITECTURE.md
│   ├── DATABASE_SCHEMA.md
│   ├── SETUP_GUIDE.md
│   └── TESTING.md
├── client/
│   ├── .env.example
│   ├── index.html
│   ├── package.json
│   ├── postcss.config.js
│   ├── tailwind.config.js
│   ├── vite.config.js
│   └── src/
│       ├── api/            # Axios client & endpoint modules
│       ├── components/     # Layout, modals, badges, pagination, states
│       ├── context/        # AuthContext (JWT session management)
│       ├── pages/          # Overview, Sources, Destinations, Events, Deliveries, Auth
│       └── utils/          # Date, JSON, URL formatting helpers
└── server/
    ├── .env.example
    ├── app.js              # Express app, middleware, route mounting
    ├── server.js           # Env validation, MongoDB connection, worker startup
    ├── jest.config.js
    ├── package.json
    ├── controllers/        # Auth, Source, Destination, Webhook, Event, Delivery, Replay, Stats
    ├── middleware/         # JWT auth & error handler
    ├── models/             # User, Source, Destination, Event, Delivery
    ├── routes/             # Express routers
    ├── services/           # deliveryService, deliveryWorker, replayService
    ├── utils/              # hmac, ssrf, secrets, validation, headers, queryParams
    └── tests/              # 8 Jest/Supertest integration & unit suites (128 tests)
```

---

## How the Application Works

1. **Register & Sign In**: Create an account on `/register` to receive a JWT token stored in `localStorage`.
2. **Create a Source**: On `/sources`, create a source (e.g., `Stripe Billing`). HookRelay generates a unique `slug` (`/api/webhooks/ingest/<slug>`) and a one-time `incomingSecret`.
3. **Add Destinations**: On `/destinations`, attach one or more `http://` or `https://` target URLs to the source. HookRelay generates a one-time `outgoingSecret` for each destination.
4. **Ingest Webhooks**: External providers `POST` JSON payloads to `/api/webhooks/ingest/<slug>` with `X-HookRelay-Signature: sha256=<hmac>`. HookRelay verifies the signature against the raw request bytes, stores the `Event`, creates `Delivery` records for each active destination, and dispatches them.
5. **Monitor, Retry & Replay**: Failed deliveries are automatically retried up to 3 total attempts by the background worker. Exhausted or failed deliveries can be inspected and manually replayed from `/events/:id` or `/deliveries`.

---

## Installation & Setup

### Prerequisites
- Node.js 18+ and npm
- MongoDB (local MongoDB Community Server or MongoDB Atlas)

### 1. Install Dependencies
```bash
# Backend
cd server
npm install

# Frontend
cd ../client
npm install
```

### 2. Configure Environment Variables

Copy the example files and fill in your values:
```bash
cp server/.env.example server/.env
cp client/.env.example client/.env
```

#### `server/.env`
| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `MONGODB_URI` | Yes | `mongodb://localhost:27017/hookrelay` | MongoDB connection string |
| `JWT_SECRET` | Yes | — | Long random secret used to sign JWTs |
| `JWT_EXPIRES_IN` | No | `1h` | JWT expiration duration |
| `CLIENT_URL` | No | `http://localhost:5173` | Allowed CORS origin |
| `PORT` | No | `5000` | Backend HTTP port |
| `DELIVERY_TIMEOUT_MS` | No | `5000` | Outbound webhook request timeout (ms) |
| `WORKER_POLL_INTERVAL_MS` | No | `5000` | Retry worker poll interval (ms) |
| `WORKER_LOCK_TIMEOUT_MS` | No | `60000` | Stale processing lock recovery threshold (ms) |
| `WORKER_BATCH_SIZE` | No | `10` | Max due retries claimed per poll cycle |
| `RETRY_BASE_DELAY_MS` | No | `10000` | Initial exponential backoff delay (ms) |
| `RETRY_MAX_DELAY_MS` | No | `300000` | Maximum retry backoff cap (ms) |

#### `client/.env`
| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `VITE_API_BASE_URL` | No | `/api` | API base URL (keep `/api` in dev to use Vite's proxy) |

### 3. Start Backend & Frontend
```bash
# Terminal 1 — Backend (http://localhost:5000)
cd server
npm run dev

# Terminal 2 — Frontend (http://localhost:5173)
cd client
npm run dev
```

See [docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md) for detailed MongoDB local & Atlas setup instructions.

---

## API Overview

| Group | Endpoints |
| --- | --- |
| **Health** | `GET /api/health` |
| **Auth** | `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me` |
| **Sources** | `GET /api/sources`, `POST /api/sources`, `GET /api/sources/:id`, `PATCH /api/sources/:id`, `POST /api/sources/:id/rotate-secret`, `DELETE /api/sources/:id` |
| **Destinations** | `GET /api/destinations`, `POST /api/destinations`, `GET /api/destinations/:id`, `PATCH /api/destinations/:id`, `POST /api/destinations/:id/rotate-secret`, `DELETE /api/destinations/:id` |
| **Ingestion** | `POST /api/webhooks/ingest/:slug` |
| **Events** | `GET /api/events`, `GET /api/events/:id`, `POST /api/events/:id/replay` |
| **Deliveries** | `GET /api/deliveries`, `POST /api/deliveries/:id/replay` |
| **Stats** | `GET /api/stats` |

Full request/response contracts are documented in [docs/API_DOCUMENTATION.md](docs/API_DOCUMENTATION.md).

---

## Security Features

- **Password Hashing**: `bcryptjs` password hashes stored in `User.passwordHash` (never returned in API responses).
- **One-Time Secret Visibility**: `Source.incomingSecret` and `Destination.outgoingSecret` are marked `select: false` in Mongoose and returned only on creation or rotation.
- **Timing-Safe HMAC Verification**: Constant-time signature verification over exact raw request bytes before JSON parsing.
- **SSRF Protection**: Blocks private, loopback, link-local, multicast, and reserved IPv4/IPv6 addresses at both destination validation and DNS resolution time, with redirect disabled (`redirect: 'manual'`).
- **HTTP Hardening**: `helmet()` security headers, `cors()`, and `express-rate-limit` on `/api/auth` routes.

---

## Testing

```bash
# Run all 8 backend Jest test suites (128 tests)
cd server
npm test

# Build frontend for production
cd ../client
npm run build
```

See [docs/TESTING.md](docs/TESTING.md) for suite breakdowns and manual end-to-end verification steps.

---

## Application Screenshots

### 1. Overview Dashboard
![Dashboard](screenshots/01-dashboard.png)
*Overview dashboard displaying live pipeline status, KPI summary cards, event status distribution, and delivery success rate analytics.*

### 2. Sources Management
![Sources](screenshots/02-sources.png)
*Webhook sources table showing incoming ingest endpoints, copyable URLs, active status badges, and secret rotation/management actions.*

### 3. Destinations Management
![Destinations](screenshots/03-destinations.png)
*Destinations view with source filtering, target webhook URLs, status toggles, and outgoing secret management.*

### 4. Events History
![Events](screenshots/04-events.png)
*Paginated incoming webhook events table with search, status, and source filters.*

### 5. Event Details & Attempt History
![Event Details](screenshots/05-event-details.png)
*Event inspection page featuring the JSON payload and request headers viewer alongside per-destination delivery status and attempt history.*

### 6. Deliveries Log
![Deliveries](screenshots/06-deliveries.png)
*Paginated delivery history showing target destinations, HTTP status codes, attempt counts, response snippets, and replay controls.*

---

## Future Enhancements

- Custom retry policies and configurable max attempts per destination.
- Dead-letter queue (DLQ) archiving and bulk replay filters.
- Event type filtering / routing rules per destination.
- Real-time WebSocket / Server-Sent Events (SSE) live stream on the dashboard.
- Role-based team workspaces and audit logs.
