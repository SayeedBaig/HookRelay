# HookRelay Database Schema

HookRelay uses MongoDB with Mongoose 7 schemas defined in `server/models/`.

---

## 1. `User` (`server/models/User.js`)

| Field | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `_id` | ObjectId | Primary key | Auto-generated |
| `email` | String | Required, unique, lowercase, trimmed | Login identifier |
| `passwordHash` | String | Required | `bcryptjs` hash |
| `name` | String | Required, trimmed | Display name |
| `createdAt`, `updatedAt` | Date | Auto (`timestamps: true`) | — |

---

## 2. `Source` (`server/models/Source.js`)

| Field | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `_id` | ObjectId | Primary key | — |
| `userId` | ObjectId | Required, ref `User` | Tenant owner |
| `name` | String | Required, max 100 | Source display name |
| `description` | String | Default `""`, max 500 | Optional description |
| `slug` | String | Required, unique, lowercase | Used in `/api/webhooks/ingest/:slug` |
| `incomingSecret` | String | Required, `select: false` | HMAC secret for verifying incoming payloads |
| `isActive` | Boolean | Default `true` | Rejects ingestion when `false` |
| `createdAt`, `updatedAt` | Date | Auto (`timestamps: true`) | — |

**Indexes**: `{ userId: 1, createdAt: -1 }`, unique `{ slug: 1 }`.

---

## 3. `Destination` (`server/models/Destination.js`)

| Field | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `_id` | ObjectId | Primary key | — |
| `userId` | ObjectId | Required, ref `User` | Tenant owner |
| `sourceId` | ObjectId | Required, ref `Source` | Parent source |
| `name` | String | Required, max 100 | Destination label |
| `url` | String | Required, max 2048 | Validated HTTP/HTTPS target URL |
| `outgoingSecret` | String | Required, `select: false` | HMAC secret for signing outbound requests |
| `isActive` | Boolean | Default `true` | Skipped during fan-out when `false` |
| `createdAt`, `updatedAt` | Date | Auto (`timestamps: true`) | — |

**Indexes**: `{ userId: 1, sourceId: 1, createdAt: -1 }`, `{ sourceId: 1, isActive: 1 }`.

---

## 4. `Event` (`server/models/Event.js`)

| Field | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `_id` | ObjectId | Primary key | — |
| `userId` | ObjectId | Required, ref `User` | Tenant owner |
| `sourceId` | ObjectId | Required, ref `Source` | Ingesting source |
| `eventType` | String | Default `"webhook.received"`, max 150 | Derived from header or payload |
| `payload` | Mixed | Required | Parsed JSON payload |
| `rawBody` | String | Required | Exact wire JSON string |
| `headers` | Map\<String\> | Default `{}` | Sanitized incoming headers |
| `status` | String | Enum: `received`, `no_destinations`, `processing`, `delivered`, `partial_failure`, `failed` | Aggregated delivery status |
| `destinationCount` | Number | Default `0`, min `0` | Active destinations matched |
| `receivedAt` | Date | Default `Date.now`, indexed | Ingestion timestamp |
| `createdAt`, `updatedAt` | Date | Auto (`timestamps: true`) | — |

**Indexes**: `{ userId: 1, receivedAt: -1 }`, `{ sourceId: 1, receivedAt: -1 }`, `{ status: 1, receivedAt: -1 }`.

---

## 5. `Delivery` (`server/models/Delivery.js`)

| Field | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `_id` | ObjectId | Primary key | — |
| `userId` | ObjectId | Required, ref `User` | Tenant owner |
| `sourceId` | ObjectId | Required, ref `Source` | Parent source |
| `eventId` | ObjectId | Required, ref `Event` | Parent event |
| `destinationId` | ObjectId | Required, ref `Destination`, indexed | Target destination |
| `destinationUrl` | String | Required | Snapshot of target URL |
| `status` | String | Enum: `pending`, `processing`, `succeeded`, `failed` | Current delivery state |
| `attemptCount` | Number | Default `0`, min `0` | Automatic attempts executed |
| `maxAttempts` | Number | Default `3`, min `1`, max `3` | Max automatic attempts |
| `nextAttemptAt` | Date | Default `Date.now` | Next scheduled retry time |
| `lockedAt`, `lockedBy` | Date / String | Nullable | Distributed worker lock fields |
| `lastHttpStatus` | Number | Nullable | Last HTTP response code |
| `lastError` | String | Nullable | Last error message |
| `lastResponseSnippet` | String | Nullable | Truncated response body (max 1000 chars) |
| `lastAttemptAt`, `succeededAt`, `failedAt` | Date | Nullable | Lifecycle timestamps |
| `replayCount`, `lastReplayedAt` | Number / Date | Default `0` / `null` | Manual replay tracking |
| `attempts` | `[Attempt]` | Default `[]` | Embedded attempt history (`attemptNumber`, `kind`, `attemptedAt`, `completedAt`, `durationMs`, `status`, `httpStatus`, `responseBodySnippet`, `errorMessage`) |

**Indexes**: Unique `{ eventId: 1, destinationId: 1 }`, `{ status: 1, nextAttemptAt: 1, lockedAt: 1 }`, `{ userId: 1, createdAt: -1 }`, `{ sourceId: 1, status: 1, createdAt: -1 }`.
