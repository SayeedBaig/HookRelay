# HookRelay Testing Guide

## Backend Automated Test Suite

The backend uses **Jest 29** (ESM mode) and **Supertest 6** across 8 test suites (128 tests total).

### Run All Backend Tests
```bash
cd server
npm test
```

> **Requirement**: MongoDB must be accessible at `MONGODB_URI` or the default test database `mongodb://localhost:27017/hookrelay-test`.

### Test Suites (`server/tests/`)

| Suite | Coverage |
| --- | --- |
| `auth.test.js` | User registration, duplicate email rejection, login, JWT verification, `/api/auth/me` |
| `sourcesDestinations.test.js` | Source & destination CRUD, secret hiding (`select: false`), secret rotation, cascade delete, tenant isolation |
| `ingestion.test.js` | Raw-body HMAC-SHA256 verification, malformed/oversized JSON rejection, inactive source handling, fan-out creation |
| `delivery.test.js` | Outbound delivery execution, outgoing HMAC signing, HTTP success/failure status updates |
| `retriesAndReplay.test.js` | Exponential backoff calculation, 3-attempt cap, atomic worker locking, stale lock recovery, manual event & delivery replay |
| `monitoringApis.test.js` | Paginated events & deliveries, search/status/source/date filters, `/api/stats` aggregation |
| `models.test.js` | Mongoose schema constraints, secret projection, unique `(eventId, destinationId)` index |
| `ssrf.test.js` | Private/loopback/link-local IPv4 & IPv6 blocking, protocol validation, DNS-resolution SSRF checks |

---

## Frontend Production Build Check

```bash
cd client
npm run build
```
Verifies JSX compilation, Tailwind CSS bundling, and Vite production asset generation in `client/dist/`.

---

## Manual End-to-End Verification

1. Start MongoDB, `server/` (`npm run dev`), and `client/` (`npm run dev`).
2. Verify `GET http://localhost:5000/api/health` returns `200 {"status":"ok"}`.
3. Register a user at `http://localhost:5173/register`.
4. Create a Source on `/sources` and copy its `incomingSecret` and ingest URL.
5. Create a Destination on `/destinations` under that source.
6. Send a signed `POST` request to `/api/webhooks/ingest/<slug>` with `Content-Type: application/json` and `X-HookRelay-Signature: sha256=<hmac>`.
7. Confirm `202 Accepted` and verify the event, payload, and delivery attempt history appear on `/`, `/events`, `/events/:id`, and `/deliveries`.
