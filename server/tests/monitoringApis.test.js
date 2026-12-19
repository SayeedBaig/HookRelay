import request from 'supertest';
import mongoose from 'mongoose';
import app from '../app.js';
import User from '../models/User.js';
import Source from '../models/Source.js';
import Destination from '../models/Destination.js';
import Event from '../models/Event.js';
import Delivery from '../models/Delivery.js';
import {
  generateIncomingSecret,
  generateOutgoingSecret,
  generateSourceSlug,
} from '../utils/secrets.js';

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

async function registerUser(email, name = 'Monitor User') {
  const res = await request(app)
    .post('/api/auth/register')
    .send({ email, password: 'password123', name });
  return { token: res.body.token, user: res.body.user };
}

async function seedDataset(userId) {
  const srcAIncoming = generateIncomingSecret();
  const srcBIncoming = generateIncomingSecret();
  const dest1Outgoing = generateOutgoingSecret();
  const dest2Outgoing = generateOutgoingSecret();

  const sourceA = await Source.create({
    userId,
    name: 'Stripe',
    slug: generateSourceSlug(),
    incomingSecret: srcAIncoming,
  });
  const sourceB = await Source.create({
    userId,
    name: 'GitHub',
    slug: generateSourceSlug(),
    incomingSecret: srcBIncoming,
  });

  const dest1 = await Destination.create({
    userId,
    sourceId: sourceA._id,
    name: 'Billing Service',
    url: 'https://billing.example.com/hook',
    outgoingSecret: dest1Outgoing,
  });
  const dest2 = await Destination.create({
    userId,
    sourceId: sourceA._id,
    name: 'Analytics Service',
    url: 'https://analytics.example.com/hook',
    outgoingSecret: dest2Outgoing,
  });

  const t1 = new Date('2026-12-01T10:00:00.000Z');
  const t2 = new Date('2026-12-05T12:00:00.000Z');
  const t3 = new Date('2026-12-10T14:00:00.000Z');
  const t4 = new Date('2026-12-15T16:00:00.000Z');

  const eDelivered = await Event.create({
    userId,
    sourceId: sourceA._id,
    eventType: 'payment.succeeded',
    payload: { amount: 1000 },
    rawBody: '{"amount":1000}',
    headers: { 'content-type': 'application/json', 'x-request-id': 'req_1' },
    status: 'delivered',
    destinationCount: 1,
    receivedAt: t1,
  });
  const eFailed = await Event.create({
    userId,
    sourceId: sourceA._id,
    eventType: 'payment.failed',
    payload: { reason: 'declined' },
    rawBody: '{"reason":"declined"}',
    headers: { 'content-type': 'application/json' },
    status: 'failed',
    destinationCount: 1,
    receivedAt: t2,
  });
  const eProcessing = await Event.create({
    userId,
    sourceId: sourceA._id,
    eventType: 'invoice.created',
    payload: { id: 'inv_1' },
    rawBody: '{"id":"inv_1"}',
    status: 'processing',
    destinationCount: 1,
    receivedAt: t3,
  });
  const eNoDest = await Event.create({
    userId,
    sourceId: sourceB._id,
    eventType: 'push.received',
    payload: { ref: 'refs/heads/main' },
    rawBody: '{"ref":"refs/heads/main"}',
    status: 'no_destinations',
    destinationCount: 0,
    receivedAt: t4,
  });

  const dSucceeded = await Delivery.create({
    userId,
    sourceId: sourceA._id,
    eventId: eDelivered._id,
    destinationId: dest1._id,
    destinationUrl: dest1.url,
    status: 'succeeded',
    attemptCount: 1,
    lastHttpStatus: 200,
    lastResponseSnippet: '{"ok":true}',
    lastAttemptAt: t1,
    succeededAt: t1,
    attempts: [
      {
        attemptNumber: 1,
        kind: 'initial',
        attemptedAt: t1,
        completedAt: t1,
        durationMs: 42,
        status: 'succeeded',
        httpStatus: 200,
        responseBodySnippet: '{"ok":true}',
        errorMessage: null,
      },
    ],
  });

  const dFailed = await Delivery.create({
    userId,
    sourceId: sourceA._id,
    eventId: eFailed._id,
    destinationId: dest2._id,
    destinationUrl: dest2.url,
    status: 'failed',
    attemptCount: 3,
    maxAttempts: 3,
    nextAttemptAt: null,
    lastHttpStatus: 500,
    lastResponseSnippet: 'boom',
    lastError: 'Destination responded with HTTP 500',
    lastAttemptAt: t2,
    failedAt: t2,
    attempts: [
      {
        attemptNumber: 1,
        kind: 'initial',
        attemptedAt: t2,
        completedAt: t2,
        durationMs: 120,
        status: 'failed',
        httpStatus: 500,
        responseBodySnippet: 'boom',
        errorMessage: 'Destination responded with HTTP 500',
      },
    ],
  });

  const dPending = await Delivery.create({
    userId,
    sourceId: sourceA._id,
    eventId: eProcessing._id,
    destinationId: dest1._id,
    destinationUrl: dest1.url,
    status: 'pending',
    attemptCount: 1,
    lastHttpStatus: 503,
    lastResponseSnippet: 'retry later',
    lastError: 'Destination responded with HTTP 503',
    lastAttemptAt: t3,
    nextAttemptAt: new Date(Date.now() + 60_000),
  });

  return {
    secrets: [srcAIncoming, srcBIncoming, dest1Outgoing, dest2Outgoing],
    sources: { sourceA, sourceB },
    destinations: { dest1, dest2 },
    events: { eDelivered, eFailed, eProcessing, eNoDest },
    deliveries: { dSucceeded, dFailed, dPending },
  };
}

describe('Dashboard Statistics API', () => {
  it('requires authentication on stats, events, and deliveries routes', async () => {
    expect((await request(app).get('/api/stats')).status).toBe(401);
    expect((await request(app).get('/api/events')).status).toBe(401);
    expect((await request(app).get('/api/events/507f1f77bcf86cd799439011')).status).toBe(401);
    expect((await request(app).get('/api/deliveries')).status).toBe(401);
  });

  it('returns zeroed metrics cleanly when user has no events', async () => {
    const { token } = await registerUser('empty@example.com');
    const res = await request(app)
      .get('/api/stats')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.events.total).toBe(0);
    expect(res.body.deliveries.total).toBe(0);
    expect(res.body.deliveries.successRate).toBe(0);
    expect(res.body.recentEvents).toEqual([]);
  });

  it('aggregates accurate event, delivery, resource counts, and recent activity without secrets', async () => {
    const alice = await registerUser('alice-stats@example.com');
    const bob = await registerUser('bob-stats@example.com');
    const data = await seedDataset(alice.user.id);
    await seedDataset(bob.user.id);

    const res = await request(app)
      .get('/api/stats')
      .set('Authorization', `Bearer ${alice.token}`);

    expect(res.status).toBe(200);
    expect(res.body.events).toEqual({
      total: 4,
      delivered: 1,
      failed: 1,
      partialFailure: 0,
      processing: 1,
      received: 0,
      noDestinations: 1,
    });
    expect(res.body.deliveries).toEqual({
      total: 3,
      succeeded: 1,
      failed: 1,
      pending: 1,
      processing: 0,
      successRate: 33.3,
    });
    expect(res.body.resources).toEqual({ sources: 2, destinations: 2 });
    expect(res.body.recentEvents).toHaveLength(4);
    expect(res.body.recentEvents[0].id).toBe(String(data.events.eNoDest._id));
    expect(res.body.recentEvents[0].source.name).toBe('GitHub');

    const bodyText = JSON.stringify(res.body);
    for (const secret of data.secrets) {
      expect(bodyText).not.toContain(secret);
    }
  });
});

describe('Event History & Inspection APIs', () => {
  it('supports pagination, sorting newest first, filtering, and search', async () => {
    const alice = await registerUser('alice-events@example.com');
    const data = await seedDataset(alice.user.id);

    // Pagination + newest-first ordering
    const page1 = await request(app)
      .get('/api/events?page=1&limit=2')
      .set('Authorization', `Bearer ${alice.token}`);
    expect(page1.status).toBe(200);
    expect(page1.body.events).toHaveLength(2);
    expect(page1.body.pagination).toEqual({
      page: 1,
      limit: 2,
      total: 4,
      totalPages: 2,
    });
    expect(page1.body.events[0].id).toBe(String(data.events.eNoDest._id));
    expect(page1.body.events[1].id).toBe(String(data.events.eProcessing._id));

    // Filter by source
    const bySource = await request(app)
      .get(`/api/events?sourceId=${data.sources.sourceB._id}`)
      .set('Authorization', `Bearer ${alice.token}`);
    expect(bySource.status).toBe(200);
    expect(bySource.body.events).toHaveLength(1);
    expect(bySource.body.events[0].eventType).toBe('push.received');

    // Filter by status
    const byStatus = await request(app)
      .get('/api/events?status=failed')
      .set('Authorization', `Bearer ${alice.token}`);
    expect(byStatus.status).toBe(200);
    expect(byStatus.body.events).toHaveLength(1);
    expect(byStatus.body.events[0].id).toBe(String(data.events.eFailed._id));

    // Filter by date range
    const byDate = await request(app)
      .get('/api/events?from=2026-12-04T00:00:00.000Z&to=2026-12-11T00:00:00.000Z')
      .set('Authorization', `Bearer ${alice.token}`);
    expect(byDate.status).toBe(200);
    expect(byDate.body.events).toHaveLength(2);
    expect(byDate.body.events.map((e) => e.eventType)).toEqual([
      'invoice.created',
      'payment.failed',
    ]);

    // Search by eventType (case-insensitive)
    const byType = await request(app)
      .get('/api/events?search=PAYMENT')
      .set('Authorization', `Bearer ${alice.token}`);
    expect(byType.status).toBe(200);
    expect(byType.body.events).toHaveLength(2);

    // Search by exact event ID
    const byId = await request(app)
      .get(`/api/events?search=${data.events.eDelivered._id}`)
      .set('Authorization', `Bearer ${alice.token}`);
    expect(byId.status).toBe(200);
    expect(byId.body.events).toHaveLength(1);
    expect(byId.body.events[0].id).toBe(String(data.events.eDelivered._id));

    // Regex metacharacters in search must not error
    const regexChars = await request(app)
      .get('/api/events?search=.*(payment')
      .set('Authorization', `Bearer ${alice.token}`);
    expect(regexChars.status).toBe(200);
    expect(regexChars.body.events).toEqual([]);
  });

  it('returns detailed event inspection with payload, source, deliveries, and attempts', async () => {
    const alice = await registerUser('alice-inspect@example.com');
    const bob = await registerUser('bob-inspect@example.com');
    const data = await seedDataset(alice.user.id);

    const res = await request(app)
      .get(`/api/events/${data.events.eFailed._id}`)
      .set('Authorization', `Bearer ${alice.token}`);

    expect(res.status).toBe(200);
    expect(res.body.event.id).toBe(String(data.events.eFailed._id));
    expect(res.body.event.payload).toEqual({ reason: 'declined' });
    expect(res.body.event.source.name).toBe('Stripe');
    expect(res.body.event.headers['content-type']).toBe('application/json');
    expect(res.body.event.rawBody).toBeUndefined();
    expect(res.body.deliveries).toHaveLength(1);
    expect(res.body.deliveries[0].destination.name).toBe('Analytics Service');
    expect(res.body.deliveries[0].lastHttpStatus).toBe(500);
    expect(res.body.deliveries[0].lastResponseSnippet).toBe('boom');
    expect(res.body.deliveries[0].automaticRetriesExhausted).toBe(true);
    expect(res.body.deliveries[0].attempts).toHaveLength(1);

    const bodyText = JSON.stringify(res.body);
    for (const secret of data.secrets) {
      expect(bodyText).not.toContain(secret);
    }

    // Ownership isolation
    const bobRes = await request(app)
      .get(`/api/events/${data.events.eFailed._id}`)
      .set('Authorization', `Bearer ${bob.token}`);
    expect(bobRes.status).toBe(404);
  });

  it('rejects invalid pagination, filter, date range, and event ID params', async () => {
    const { token } = await registerUser('validate-events@example.com');

    expect((await request(app).get('/api/events?page=0').set('Authorization', `Bearer ${token}`)).status).toBe(400);
    expect((await request(app).get('/api/events?limit=200').set('Authorization', `Bearer ${token}`)).status).toBe(400);
    expect((await request(app).get('/api/events?status=bogus').set('Authorization', `Bearer ${token}`)).status).toBe(400);
    expect((await request(app).get('/api/events?sourceId=bad-id').set('Authorization', `Bearer ${token}`)).status).toBe(400);
    expect((await request(app).get('/api/events?from=not-a-date').set('Authorization', `Bearer ${token}`)).status).toBe(400);
    expect(
      (
        await request(app)
          .get('/api/events?from=2026-12-20T00:00:00Z&to=2026-12-01T00:00:00Z')
          .set('Authorization', `Bearer ${token}`)
      ).status
    ).toBe(400);
    expect((await request(app).get('/api/events/not-an-id').set('Authorization', `Bearer ${token}`)).status).toBe(400);
  });
});

describe('Delivery History API', () => {
  it('lists deliveries with filters, response details, pagination, and ownership isolation', async () => {
    const alice = await registerUser('alice-deliv@example.com');
    const bob = await registerUser('bob-deliv@example.com');
    const data = await seedDataset(alice.user.id);
    await seedDataset(bob.user.id);

    const allRes = await request(app)
      .get('/api/deliveries?page=1&limit=2')
      .set('Authorization', `Bearer ${alice.token}`);
    expect(allRes.status).toBe(200);
    expect(allRes.body.deliveries).toHaveLength(2);
    expect(allRes.body.pagination).toEqual({
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
    });

    const byStatus = await request(app)
      .get('/api/deliveries?status=failed')
      .set('Authorization', `Bearer ${alice.token}`);
    expect(byStatus.status).toBe(200);
    expect(byStatus.body.deliveries).toHaveLength(1);
    expect(byStatus.body.deliveries[0].lastHttpStatus).toBe(500);
    expect(byStatus.body.deliveries[0].attemptCount).toBe(3);
    expect(byStatus.body.deliveries[0].lastResponseSnippet).toBe('boom');
    expect(byStatus.body.deliveries[0].automaticRetriesExhausted).toBe(true);
    expect(byStatus.body.deliveries[0].event.eventType).toBe('payment.failed');
    expect(byStatus.body.deliveries[0].destination.name).toBe('Analytics Service');

    const byEvent = await request(app)
      .get(`/api/deliveries?eventId=${data.events.eDelivered._id}`)
      .set('Authorization', `Bearer ${alice.token}`);
    expect(byEvent.status).toBe(200);
    expect(byEvent.body.deliveries).toHaveLength(1);
    expect(byEvent.body.deliveries[0].id).toBe(String(data.deliveries.dSucceeded._id));

    const byDest = await request(app)
      .get(`/api/deliveries?destinationId=${data.destinations.dest1._id}`)
      .set('Authorization', `Bearer ${alice.token}`);
    expect(byDest.status).toBe(200);
    expect(byDest.body.deliveries).toHaveLength(2);

    const bodyText = JSON.stringify(allRes.body);
    for (const secret of data.secrets) {
      expect(bodyText).not.toContain(secret);
    }

    // Invalid filters
    expect((await request(app).get('/api/deliveries?status=unknown').set('Authorization', `Bearer ${alice.token}`)).status).toBe(400);
    expect((await request(app).get('/api/deliveries?eventId=invalid').set('Authorization', `Bearer ${alice.token}`)).status).toBe(400);
    expect((await request(app).get('/api/deliveries?destinationId=invalid').set('Authorization', `Bearer ${alice.token}`)).status).toBe(400);
  });
});
