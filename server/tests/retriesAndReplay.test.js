import request from 'supertest';
import mongoose from 'mongoose';
import app from '../app.js';
import User from '../models/User.js';
import Source from '../models/Source.js';
import Destination from '../models/Destination.js';
import Event from '../models/Event.js';
import Delivery from '../models/Delivery.js';
import { signPayload, verifySignature } from '../utils/hmac.js';
import { computeBackoffDelayMs } from '../services/deliveryService.js';
import {
  claimNextDelivery,
  recoverStaleReplayLocks,
  processDueDeliveries,
  createDeliveryWorker,
} from '../services/deliveryWorker.js';

const TEST_MONGODB_URI =
  process.env.MONGODB_URI || 'mongodb://localhost:27017/hookrelay-test';

beforeAll(async () => {
  process.env.JWT_SECRET ||= 'test-jwt-secret-key';
  await mongoose.connect(TEST_MONGODB_URI, {
    serverSelectionTimeoutMS: 5000,
  });
  await Promise.all([Source.init(), Destination.init(), Event.init(), Delivery.init()]);
});

afterEach(async () => {
  delete app.locals.deliveryRequestFn;
  delete app.locals.deliveryLookup;

  if (mongoose.connection.readyState === 1) {
    await Promise.all([
      User.deleteMany({}),
      Source.deleteMany({}),
      Destination.deleteMany({}),
      Event.deleteMany({}),
      Delivery.deleteMany({}),
    ]);
  }
});

afterAll(async () => {
  if (mongoose.connection.readyState === 1) {
    await mongoose.connection.close();
  }
});

async function seedUserSourceAndDests(email, destConfigs) {
  const reg = await request(app)
    .post('/api/auth/register')
    .send({ email, password: 'password123', name: 'Retry Tester' });
  const token = reg.body.token;

  const srcRes = await request(app)
    .post('/api/sources')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'Orders' });

  const destinations = [];
  for (const cfg of destConfigs) {
    const destRes = await request(app)
      .post('/api/destinations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sourceId: srcRes.body.source.id,
        name: cfg.name,
        url: cfg.url,
        isActive: cfg.isActive ?? true,
      });
    destinations.push({
      ...destRes.body.destination,
      outgoingSecret: destRes.body.outgoingSecret,
    });
  }

  return {
    token,
    user: reg.body.user,
    source: srcRes.body.source,
    incomingSecret: srcRes.body.incomingSecret,
    destinations,
  };
}

async function ingest(source, incomingSecret, rawBody) {
  return request(app)
    .post(source.ingestPath)
    .set('Content-Type', 'application/json')
    .set('X-HookRelay-Event', 'order.created')
    .set('X-HookRelay-Signature', signPayload(rawBody, incomingSecret))
    .send(rawBody);
}

describe('Exponential Backoff', () => {
  it('computes exponential backoff with capping', () => {
    expect(computeBackoffDelayMs(1, 1000, 10_000)).toBe(1000);
    expect(computeBackoffDelayMs(2, 1000, 10_000)).toBe(2000);
    expect(computeBackoffDelayMs(3, 1000, 10_000)).toBe(4000);
    expect(computeBackoffDelayMs(5, 1000, 10_000)).toBe(10_000);
  });
});

describe('Automatic Retries & 3-Attempt Maximum', () => {
  it('schedules retries with persisted nextAttemptAt and stops after 3 total automatic attempts', async () => {
    const ctx = await seedUserSourceAndDests('max3@example.com', [
      { name: 'Flaky', url: 'https://flaky.example.com/hook' },
    ]);

    let callCount = 0;
    const failFn = async () => {
      callCount += 1;
      return {
        ok: false,
        httpStatus: 500,
        responseBodySnippet: `fail-${callCount}`,
        errorMessage: 'Downstream 500',
      };
    };

    app.locals.deliveryRequestFn = failFn;

    // Attempt 1 (initial) on ingest
    const ingestRes = await ingest(ctx.source, ctx.incomingSecret, '{"order":1}');
    expect(ingestRes.status).toBe(202);
    expect(ingestRes.body.event.status).toBe('processing');
    expect(callCount).toBe(1);

    let delivery = await Delivery.findOne({ eventId: ingestRes.body.event.id });
    expect(delivery.status).toBe('pending');
    expect(delivery.attemptCount).toBe(1);
    expect(delivery.nextAttemptAt).toBeInstanceOf(Date);
    expect(delivery.attempts).toHaveLength(1);
    expect(delivery.attempts[0].kind).toBe('initial');

    // Attempt 2 is NOT claimed before nextAttemptAt
    const earlyRun = await processDueDeliveries({
      requestFn: failFn,
      retryBaseDelayMs: 5000,
      now: new Date(delivery.nextAttemptAt.getTime() - 1000),
    });
    expect(earlyRun.processedCount).toBe(0);
    expect(callCount).toBe(1);

    // Attempt 2 executes when due
    const run2 = await processDueDeliveries({
      requestFn: failFn,
      retryBaseDelayMs: 5000,
      now: new Date(delivery.nextAttemptAt.getTime() + 10),
    });
    expect(run2.processedCount).toBe(1);
    expect(callCount).toBe(2);

    delivery = await Delivery.findById(delivery._id);
    expect(delivery.status).toBe('pending');
    expect(delivery.attemptCount).toBe(2);
    expect(delivery.nextAttemptAt).toBeInstanceOf(Date);
    expect(delivery.attempts[1].kind).toBe('retry');

    let event = await Event.findById(ingestRes.body.event.id);
    expect(event.status).toBe('processing');

    // Attempt 3 (final automatic attempt)
    const run3 = await processDueDeliveries({
      requestFn: failFn,
      retryBaseDelayMs: 5000,
      now: new Date(delivery.nextAttemptAt.getTime() + 10),
    });
    expect(run3.processedCount).toBe(1);
    expect(callCount).toBe(3);

    delivery = await Delivery.findById(delivery._id);
    expect(delivery.status).toBe('failed');
    expect(delivery.attemptCount).toBe(3);
    expect(delivery.nextAttemptAt).toBeNull();
    expect(delivery.failedAt).toBeInstanceOf(Date);
    expect(delivery.attempts).toHaveLength(3);
    expect(delivery.attempts.map((a) => a.kind)).toEqual(['initial', 'retry', 'retry']);

    event = await Event.findById(ingestRes.body.event.id);
    expect(event.status).toBe('failed');

    // Must NOT attempt a 4th automatic delivery even far in the future
    const run4 = await processDueDeliveries({
      requestFn: failFn,
      now: new Date(Date.now() + 3600_000),
    });
    expect(run4.processedCount).toBe(0);
    expect(callCount).toBe(3);
  });

  it('never retries a successful delivery', async () => {
    const ctx = await seedUserSourceAndDests('noretry@example.com', [
      { name: 'Healthy', url: 'https://healthy.example.com/hook' },
    ]);

    let callCount = 0;
    const okFn = async () => {
      callCount += 1;
      return { ok: true, httpStatus: 200, responseBodySnippet: 'ok', errorMessage: null };
    };
    app.locals.deliveryRequestFn = okFn;

    const ingestRes = await ingest(ctx.source, ctx.incomingSecret, '{"ok":true}');
    expect(ingestRes.body.event.status).toBe('delivered');
    expect(callCount).toBe(1);

    const workerRun = await processDueDeliveries({
      requestFn: okFn,
      now: new Date(Date.now() + 3600_000),
    });
    expect(workerRun.processedCount).toBe(0);
    expect(callCount).toBe(1);
  });
});

describe('Atomic Job Claiming, Stale Lock Recovery & Worker Restart', () => {
  it('allows only one worker to claim the same pending delivery concurrently', async () => {
    const ctx = await seedUserSourceAndDests('atomic@example.com', [
      { name: 'Receiver', url: 'https://receiver.example.com/hook' },
    ]);

    const event = await Event.create({
      userId: ctx.user.id,
      sourceId: ctx.source.id,
      eventType: 'order.created',
      payload: { id: 1 },
      rawBody: '{"id":1}',
      status: 'processing',
      destinationCount: 1,
    });

    const delivery = await Delivery.create({
      userId: ctx.user.id,
      sourceId: ctx.source.id,
      eventId: event._id,
      destinationId: ctx.destinations[0].id,
      destinationUrl: ctx.destinations[0].url,
      status: 'pending',
      attemptCount: 1,
      nextAttemptAt: new Date(Date.now() - 1000),
    });

    const [claimA, claimB, claimC] = await Promise.all([
      claimNextDelivery({ workerId: 'worker_A' }),
      claimNextDelivery({ workerId: 'worker_B' }),
      claimNextDelivery({ workerId: 'worker_C' }),
    ]);

    const winners = [claimA, claimB, claimC].filter(Boolean);
    expect(winners).toHaveLength(1);
    expect(String(winners[0]._id)).toBe(String(delivery._id));
    expect(winners[0].status).toBe('processing');
    expect(winners[0].lockedBy).toMatch(/^worker_[ABC]$/);
  });

  it('recovers stale processing locks left behind by a crashed worker', async () => {
    const ctx = await seedUserSourceAndDests('stale@example.com', [
      { name: 'Receiver', url: 'https://receiver.example.com/hook' },
    ]);

    const event = await Event.create({
      userId: ctx.user.id,
      sourceId: ctx.source.id,
      eventType: 'order.created',
      payload: { id: 2 },
      rawBody: '{"id":2}',
      status: 'processing',
      destinationCount: 1,
    });

    // Simulate a job claimed 2 minutes ago by a crashed worker
    const delivery = await Delivery.create({
      userId: ctx.user.id,
      sourceId: ctx.source.id,
      eventId: event._id,
      destinationId: ctx.destinations[0].id,
      destinationUrl: ctx.destinations[0].url,
      status: 'processing',
      attemptCount: 1,
      lockedAt: new Date(Date.now() - 120_000),
      lockedBy: 'crashed_worker',
      nextAttemptAt: new Date(Date.now() - 120_000),
    });

    // Fresh lock timeout (5 minutes) must NOT steal the job
    const notStale = await claimNextDelivery({
      workerId: 'new_worker',
      lockTimeoutMs: 300_000,
    });
    expect(notStale).toBeNull();

    // Expired lock timeout (60 seconds) MUST recover and complete the job
    const run = await processDueDeliveries({
      workerId: 'recovery_worker',
      lockTimeoutMs: 60_000,
      requestFn: async () => ({
        ok: true,
        httpStatus: 200,
        responseBodySnippet: 'recovered',
        errorMessage: null,
      }),
    });

    expect(run.processedCount).toBe(1);
    const updated = await Delivery.findById(delivery._id);
    expect(updated.status).toBe('succeeded');
    expect(updated.attemptCount).toBe(2);
    expect(updated.lockedAt).toBeNull();
    expect(updated.lockedBy).toBeNull();

    const updatedEvent = await Event.findById(event._id);
    expect(updatedEvent.status).toBe('delivered');
  });

  it('recovers stale locks on exhausted deliveries stuck during manual replay', async () => {
    const ctx = await seedUserSourceAndDests('stalereplay@example.com', [
      { name: 'Receiver', url: 'https://receiver.example.com/hook' },
    ]);

    const event = await Event.create({
      userId: ctx.user.id,
      sourceId: ctx.source.id,
      eventType: 'order.created',
      payload: { id: 3 },
      rawBody: '{"id":3}',
      status: 'processing',
      destinationCount: 1,
    });

    const delivery = await Delivery.create({
      userId: ctx.user.id,
      sourceId: ctx.source.id,
      eventId: event._id,
      destinationId: ctx.destinations[0].id,
      destinationUrl: ctx.destinations[0].url,
      status: 'processing',
      attemptCount: 3,
      maxAttempts: 3,
      replayCount: 1,
      lockedAt: new Date(Date.now() - 120_000),
      lockedBy: 'crashed_replay',
      nextAttemptAt: null,
    });

    const recovered = await recoverStaleReplayLocks({ lockTimeoutMs: 60_000 });
    expect(recovered).toBe(1);

    const updated = await Delivery.findById(delivery._id);
    expect(updated.status).toBe('failed');
    expect(updated.lockedAt).toBeNull();
    expect(updated.lockedBy).toBeNull();

    const updatedEvent = await Event.findById(event._id);
    expect(updatedEvent.status).toBe('failed');
  });

  it('picks up persisted retries when a new worker restarts and stops cleanly', async () => {
    const ctx = await seedUserSourceAndDests('restart@example.com', [
      { name: 'Receiver', url: 'https://receiver.example.com/hook' },
    ]);

    // Attempt 1 fails and persists nextAttemptAt
    app.locals.deliveryRequestFn = async () => ({
      ok: false,
      httpStatus: 503,
      responseBodySnippet: 'down',
      errorMessage: 'HTTP 503',
    });

    const ingestRes = await ingest(ctx.source, ctx.incomingSecret, '{"restart":true}');
    const delivery = await Delivery.findOne({ eventId: ingestRes.body.event.id });
    expect(delivery.status).toBe('pending');

    // Simulate time passing while server was down
    await Delivery.findByIdAndUpdate(delivery._id, {
      $set: { nextAttemptAt: new Date(Date.now() - 500) },
    });

    // Start a brand-new worker instance (simulating process restart)
    const worker = createDeliveryWorker({
      pollIntervalMs: 60_000,
      requestFn: async () => ({
        ok: true,
        httpStatus: 200,
        responseBodySnippet: 'back-up',
        errorMessage: null,
      }),
    });

    worker.start();
    expect(worker.isRunning()).toBe(true);
    await worker.stop();
    expect(worker.isRunning()).toBe(false);

    const afterRestart = await Delivery.findById(delivery._id);
    expect(afterRestart.status).toBe('succeeded');
    expect(afterRestart.attemptCount).toBe(2);

    const updatedEvent = await Event.findById(ingestRes.body.event.id);
    expect(updatedEvent.status).toBe('delivered');
  });
});

describe('Manual Replay API', () => {
  it('replays only failed destinations, preserves rawBody/signing, and updates Event status', async () => {
    const ctx = await seedUserSourceAndDests('replay@example.com', [
      { name: 'Good Dest', url: 'https://good.example.com/hook' },
      { name: 'Bad Dest', url: 'https://bad.example.com/hook' },
    ]);

    const rawBody = '{  "event": "order.created",  "id": "ord_42" }';
    const hits = [];
    const initialFn = async ({ url, headers, body }) => {
      hits.push({ phase: 'initial', url, headers, body });
      if (url.includes('good.example.com')) {
        return { ok: true, httpStatus: 200, responseBodySnippet: 'ok', errorMessage: null };
      }
      return { ok: false, httpStatus: 502, responseBodySnippet: 'bad gw', errorMessage: 'HTTP 502' };
    };

    app.locals.deliveryRequestFn = initialFn;
    const ingestRes = await ingest(ctx.source, ctx.incomingSecret, rawBody);
    const eventId = ingestRes.body.event.id;

    // Exhaust the remaining 2 automatic retries for the failed destination
    let badDelivery = await Delivery.findOne({
      eventId,
      destinationUrl: 'https://bad.example.com/hook',
    });
    for (let i = 0; i < 2; i += 1) {
      await processDueDeliveries({
        requestFn: initialFn,
        now: new Date(badDelivery.nextAttemptAt.getTime() + 10),
      });
      badDelivery = await Delivery.findById(badDelivery._id);
    }

    expect(badDelivery.status).toBe('failed');
    expect(badDelivery.attemptCount).toBe(3);

    const goodDelivery = await Delivery.findOne({
      eventId,
      destinationUrl: 'https://good.example.com/hook',
    });
    expect(goodDelivery.status).toBe('succeeded');
    expect(goodDelivery.attemptCount).toBe(1);

    let event = await Event.findById(eventId);
    expect(event.status).toBe('partial_failure');

    // Now the bad destination recovers; manual replay MUST hit ONLY bad.example.com
    const replayHits = [];
    app.locals.deliveryRequestFn = async ({ url, headers, body }) => {
      replayHits.push({ url, headers, body });
      return { ok: true, httpStatus: 200, responseBodySnippet: 'replayed-ok', errorMessage: null };
    };

    const replayRes = await request(app)
      .post(`/api/events/${eventId}/replay`)
      .set('Authorization', `Bearer ${ctx.token}`);

    expect(replayRes.status).toBe(200);
    expect(replayRes.body.replayedCount).toBe(1);
    expect(replayRes.body.skippedCount).toBe(1);
    expect(replayRes.body.eventStatus).toBe('delivered');
    expect(replayHits).toHaveLength(1);
    expect(replayHits[0].url).toBe('https://bad.example.com/hook');
    expect(replayHits[0].body).toBe(rawBody);

    const badDestSecret = ctx.destinations.find((d) =>
      d.url.includes('bad.example.com')
    ).outgoingSecret;
    expect(
      verifySignature(
        replayHits[0].body,
        replayHits[0].headers['X-HookRelay-Signature'],
        badDestSecret
      )
    ).toBe(true);
    expect(
      verifySignature(
        replayHits[0].body,
        replayHits[0].headers['X-HookRelay-Signature'],
        ctx.incomingSecret
      )
    ).toBe(false);

    // Check attempt separation and untouched succeeded delivery
    const reloadedBad = await Delivery.findById(badDelivery._id);
    expect(reloadedBad.status).toBe('succeeded');
    expect(reloadedBad.attemptCount).toBe(3); // automatic count unchanged
    expect(reloadedBad.replayCount).toBe(1);
    expect(reloadedBad.lastReplayedAt).toBeInstanceOf(Date);
    expect(reloadedBad.attempts).toHaveLength(4);
    expect(reloadedBad.attempts[3].kind).toBe('manual_replay');

    const reloadedGood = await Delivery.findById(goodDelivery._id);
    expect(reloadedGood.attemptCount).toBe(1);
    expect(reloadedGood.replayCount).toBe(0);

    // Replaying again when all succeeded must be rejected with 409
    const secondReplay = await request(app)
      .post(`/api/events/${eventId}/replay`)
      .set('Authorization', `Bearer ${ctx.token}`);
    expect(secondReplay.status).toBe(409);

    event = await Event.findById(eventId);
    expect(event.status).toBe('delivered');
  });

  it('keeps failed exhausted delivery failed (no extra auto-retries) when manual replay fails', async () => {
    const ctx = await seedUserSourceAndDests('replayfail@example.com', [
      { name: 'Still Down', url: 'https://down.example.com/hook' },
    ]);

    const failFn = async () => ({
      ok: false,
      httpStatus: 500,
      responseBodySnippet: 'still-down',
      errorMessage: 'HTTP 500',
    });
    app.locals.deliveryRequestFn = failFn;

    const ingestRes = await ingest(ctx.source, ctx.incomingSecret, '{"x":1}');
    const eventId = ingestRes.body.event.id;
    let delivery = await Delivery.findOne({ eventId });

    // Exhaust automatic attempts 2 and 3
    for (let i = 0; i < 2; i += 1) {
      await processDueDeliveries({
        requestFn: failFn,
        now: new Date(delivery.nextAttemptAt.getTime() + 10),
      });
      delivery = await Delivery.findById(delivery._id);
    }
    expect(delivery.status).toBe('failed');
    expect(delivery.attemptCount).toBe(3);

    // Manual replay via single-delivery endpoint fails again
    const replayRes = await request(app)
      .post(`/api/deliveries/${delivery._id}/replay`)
      .set('Authorization', `Bearer ${ctx.token}`);

    expect(replayRes.status).toBe(200);
    expect(replayRes.body.eventStatus).toBe('failed');
    expect(replayRes.body.delivery.status).toBe('failed');
    expect(replayRes.body.delivery.attemptCount).toBe(3);
    expect(replayRes.body.delivery.automaticRetriesExhausted).toBe(true);
    expect(replayRes.body.delivery.replayCount).toBe(1);
    expect(replayRes.body.delivery.nextAttemptAt).toBeNull();
    expect(replayRes.body.delivery.attempts[3].kind).toBe('manual_replay');

    // Worker must NOT automatically retry after failed manual replay
    const workerRun = await processDueDeliveries({
      requestFn: failFn,
      now: new Date(Date.now() + 3600_000),
    });
    expect(workerRun.processedCount).toBe(0);
  });

  it('prevents concurrent manual replay requests from causing duplicate work', async () => {
    const ctx = await seedUserSourceAndDests('concurrent@example.com', [
      { name: 'Slow Dest', url: 'https://slow-replay.example.com/hook' },
    ]);

    const event = await Event.create({
      userId: ctx.user.id,
      sourceId: ctx.source.id,
      eventType: 'order.created',
      payload: { id: 9 },
      rawBody: '{"id":9}',
      status: 'failed',
      destinationCount: 1,
    });
    const delivery = await Delivery.create({
      userId: ctx.user.id,
      sourceId: ctx.source.id,
      eventId: event._id,
      destinationId: ctx.destinations[0].id,
      destinationUrl: ctx.destinations[0].url,
      status: 'failed',
      attemptCount: 3,
      maxAttempts: 3,
      nextAttemptAt: null,
      failedAt: new Date(),
    });

    let execCount = 0;
    app.locals.deliveryRequestFn = async () => {
      execCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 120));
      return { ok: true, httpStatus: 200, responseBodySnippet: 'ok', errorMessage: null };
    };

    const [resA, resB] = await Promise.all([
      request(app)
        .post(`/api/deliveries/${delivery._id}/replay`)
        .set('Authorization', `Bearer ${ctx.token}`),
      request(app)
        .post(`/api/deliveries/${delivery._id}/replay`)
        .set('Authorization', `Bearer ${ctx.token}`),
    ]);

    expect([resA.status, resB.status].sort()).toEqual([200, 409]);
    expect(execCount).toBe(1);

    const updated = await Delivery.findById(delivery._id);
    expect(updated.replayCount).toBe(1);
    expect(updated.status).toBe('succeeded');
  });

  it('enforces authentication and ownership on replay endpoints', async () => {
    const alice = await seedUserSourceAndDests('alice-replay@example.com', [
      { name: 'Alice Dest', url: 'https://alice.example.com/hook' },
    ]);
    const bob = await request(app)
      .post('/api/auth/register')
      .send({ email: 'bob-replay@example.com', password: 'password123', name: 'Bob' });

    const event = await Event.create({
      userId: alice.user.id,
      sourceId: alice.source.id,
      eventType: 'order.created',
      payload: { id: 10 },
      rawBody: '{"id":10}',
      status: 'failed',
      destinationCount: 1,
    });
    const delivery = await Delivery.create({
      userId: alice.user.id,
      sourceId: alice.source.id,
      eventId: event._id,
      destinationId: alice.destinations[0].id,
      destinationUrl: alice.destinations[0].url,
      status: 'failed',
      attemptCount: 3,
      maxAttempts: 3,
      nextAttemptAt: null,
    });

    const unauthEvent = await request(app).post(`/api/events/${event._id}/replay`);
    expect(unauthEvent.status).toBe(401);

    const bobEvent = await request(app)
      .post(`/api/events/${event._id}/replay`)
      .set('Authorization', `Bearer ${bob.body.token}`);
    expect(bobEvent.status).toBe(404);

    const bobDelivery = await request(app)
      .post(`/api/deliveries/${delivery._id}/replay`)
      .set('Authorization', `Bearer ${bob.body.token}`);
    expect(bobDelivery.status).toBe(404);
  });
});
