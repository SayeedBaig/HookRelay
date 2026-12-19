import http from 'http';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../app.js';
import User from '../models/User.js';
import Source from '../models/Source.js';
import Destination from '../models/Destination.js';
import Event from '../models/Event.js';
import Delivery from '../models/Delivery.js';
import { signPayload, verifySignature } from '../utils/hmac.js';
import { sendPinnedRequest } from '../utils/ssrf.js';
import { createDeliveriesForEvent } from '../services/deliveryService.js';

const TEST_MONGODB_URI =
  process.env.MONGODB_URI || 'mongodb://localhost:27017/hookrelay-test';

function startReceiverServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const rawBody = Buffer.concat(chunks).toString('utf8');
        handler(req, res, rawBody);
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, port });
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(resolve));
}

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

async function setupSourceWithDestination(email, destUrl, isActive = true) {
  const reg = await request(app)
    .post('/api/auth/register')
    .send({ email, password: 'password123', name: 'Delivery Tester' });
  const token = reg.body.token;

  const srcRes = await request(app)
    .post('/api/sources')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'Orders Source' });

  const destRes = await request(app)
    .post('/api/destinations')
    .set('Authorization', `Bearer ${token}`)
    .send({
      sourceId: srcRes.body.source.id,
      name: 'Primary Receiver',
      url: destUrl,
      isActive,
    });

  return {
    token,
    user: reg.body.user,
    source: srcRes.body.source,
    incomingSecret: srcRes.body.incomingSecret,
    destination: destRes.body.destination,
    outgoingSecret: destRes.body.outgoingSecret,
  };
}

describe('Outgoing Webhook Delivery', () => {
  it('delivers raw payload signed with outgoingSecret (not incomingSecret) and records outcome', async () => {
    let captured = null;
    const { server, port } = await startReceiverServer((req, res, rawBody) => {
      captured = { url: req.url, headers: req.headers, rawBody };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ received: true }));
    });

    try {
      const ctx = await setupSourceWithDestination(
        'success@example.com',
        `http://receiver.example.com:${port}/webhooks/orders`
      );

      // Route the pinned request to the local test receiver without bypassing SSRF validation in production.
      app.locals.deliveryRequestFn = (opts) =>
        sendPinnedRequest({
          ...opts,
          address: '127.0.0.1',
          family: 4,
        });

      const rawBody = '{  "event": "order.created",  "amount": 2500 }';
      const ingestRes = await request(app)
        .post(ctx.source.ingestPath)
        .set('Content-Type', 'application/json')
        .set('X-HookRelay-Event', 'order.created')
        .set('X-HookRelay-Signature', signPayload(rawBody, ctx.incomingSecret))
        .send(rawBody);

      expect(ingestRes.status).toBe(202);
      expect(ingestRes.body.event.status).toBe('delivered');
      expect(ingestRes.body.event.deliveryCount).toBe(1);
      expect(JSON.stringify(ingestRes.body)).not.toContain(ctx.incomingSecret);
      expect(JSON.stringify(ingestRes.body)).not.toContain(ctx.outgoingSecret);

      // Verify exact raw payload and outgoing HMAC headers received by destination
      expect(captured).not.toBeNull();
      expect(captured.url).toBe('/webhooks/orders');
      expect(captured.rawBody).toBe(rawBody);
      expect(captured.headers['x-hookrelay-event']).toBe('order.created');
      expect(captured.headers['x-hookrelay-event-id']).toBe(ingestRes.body.event.id);
      expect(captured.headers['x-hookrelay-delivery-id']).toBeDefined();
      expect(captured.headers['x-hookrelay-timestamp']).toBeDefined();
      expect(
        verifySignature(
          captured.rawBody,
          captured.headers['x-hookrelay-signature'],
          ctx.outgoingSecret
        )
      ).toBe(true);
      expect(
        verifySignature(
          captured.rawBody,
          captured.headers['x-hookrelay-signature'],
          ctx.incomingSecret
        )
      ).toBe(false);

      // Verify Delivery document and Event status in MongoDB
      const delivery = await Delivery.findOne({ eventId: ingestRes.body.event.id });
      expect(delivery.status).toBe('succeeded');
      expect(delivery.attemptCount).toBe(1);
      expect(delivery.lastHttpStatus).toBe(200);
      expect(delivery.lastError).toBeNull();
      expect(delivery.lastResponseSnippet).toBe('{"received":true}');
      expect(delivery.succeededAt).toBeInstanceOf(Date);
      expect(delivery.failedAt).toBeNull();
      expect(delivery.attempts).toHaveLength(1);
      expect(delivery.attempts[0].kind).toBe('initial');
      expect(delivery.attempts[0].status).toBe('succeeded');
      expect(delivery.attempts[0].durationMs).toBeGreaterThanOrEqual(0);

      const event = await Event.findById(ingestRes.body.event.id);
      expect(event.status).toBe('delivered');
    } finally {
      await closeServer(server);
    }
  });

  it('schedules retry on HTTP 500 failure and keeps parent Event status processing', async () => {
    const { server, port } = await startReceiverServer((req, res) => {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Internal downstream error');
    });

    try {
      const ctx = await setupSourceWithDestination(
        'fail@example.com',
        `http://failing.example.com:${port}/hook`
      );

      app.locals.deliveryRequestFn = (opts) =>
        sendPinnedRequest({ ...opts, address: '127.0.0.1', family: 4 });

      const rawBody = '{"event":"order.failed"}';
      const ingestRes = await request(app)
        .post(ctx.source.ingestPath)
        .set('Content-Type', 'application/json')
        .set('X-HookRelay-Signature', signPayload(rawBody, ctx.incomingSecret))
        .send(rawBody);

      expect(ingestRes.status).toBe(202);
      expect(ingestRes.body.event.status).toBe('processing');

      const delivery = await Delivery.findOne({ eventId: ingestRes.body.event.id });
      expect(delivery.status).toBe('pending');
      expect(delivery.attemptCount).toBe(1);
      expect(delivery.nextAttemptAt).toBeInstanceOf(Date);
      expect(delivery.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
      expect(delivery.lastHttpStatus).toBe(500);
      expect(delivery.lastResponseSnippet).toBe('Internal downstream error');
      expect(delivery.lastError).toMatch(/500/);
      expect(delivery.failedAt).toBeNull();
      expect(delivery.attempts).toHaveLength(1);
      expect(delivery.attempts[0].status).toBe('failed');
    } finally {
      await closeServer(server);
    }
  });

  it('keeps parent Event processing when one destination succeeds and another schedules retry', async () => {
    const { server, port } = await startReceiverServer((req, res) => {
      if (req.url === '/ok') {
        res.writeHead(200);
        res.end('accepted');
        return;
      }
      res.writeHead(503);
      res.end('unavailable');
    });

    try {
      const ctx = await setupSourceWithDestination(
        'partial@example.com',
        `http://ok.example.com:${port}/ok`
      );

      await request(app)
        .post('/api/destinations')
        .set('Authorization', `Bearer ${ctx.token}`)
        .send({
          sourceId: ctx.source.id,
          name: 'Failing Receiver',
          url: `http://down.example.com:${port}/fail`,
        });

      app.locals.deliveryRequestFn = (opts) =>
        sendPinnedRequest({ ...opts, address: '127.0.0.1', family: 4 });

      const rawBody = '{"event":"invoice.sent"}';
      const ingestRes = await request(app)
        .post(ctx.source.ingestPath)
        .set('Content-Type', 'application/json')
        .set('X-HookRelay-Signature', signPayload(rawBody, ctx.incomingSecret))
        .send(rawBody);

      expect(ingestRes.status).toBe(202);
      expect(ingestRes.body.event.status).toBe('processing');
      expect(ingestRes.body.event.deliveryCount).toBe(2);

      const deliveries = await Delivery.find({ eventId: ingestRes.body.event.id });
      expect(deliveries).toHaveLength(2);
      expect(deliveries.map((d) => d.status).sort()).toEqual(['pending', 'succeeded']);
    } finally {
      await closeServer(server);
    }
  });

  it('records timeout failures and schedules retry without hanging', async () => {
    const { server, port } = await startReceiverServer((req, res) => {
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200);
          res.end('late');
        }
      }, 500);
    });

    try {
      const ctx = await setupSourceWithDestination(
        'timeout@example.com',
        `http://slow.example.com:${port}/hook`
      );

      app.locals.deliveryRequestFn = (opts) =>
        sendPinnedRequest({ ...opts, address: '127.0.0.1', family: 4, timeoutMs: 100 });

      const rawBody = '{"event":"slow.test"}';
      const ingestRes = await request(app)
        .post(ctx.source.ingestPath)
        .set('Content-Type', 'application/json')
        .set('X-HookRelay-Signature', signPayload(rawBody, ctx.incomingSecret))
        .send(rawBody);

      expect(ingestRes.status).toBe(202);
      expect(ingestRes.body.event.status).toBe('processing');

      const delivery = await Delivery.findOne({ eventId: ingestRes.body.event.id });
      expect(delivery.status).toBe('pending');
      expect(delivery.nextAttemptAt).toBeInstanceOf(Date);
      expect(delivery.lastHttpStatus).toBeNull();
      expect(delivery.lastError).toMatch(/timed out/i);
    } finally {
      await closeServer(server);
    }
  });

  it('blocks redirect responses during delivery without following Location', async () => {
    let redirectedHit = false;
    const { server, port } = await startReceiverServer((req, res) => {
      if (req.url === '/start') {
        res.writeHead(302, { Location: `http://127.0.0.1:${port}/secret` });
        res.end();
        return;
      }
      redirectedHit = true;
      res.writeHead(200);
      res.end('internal');
    });

    try {
      const ctx = await setupSourceWithDestination(
        'redirect@example.com',
        `http://redirect.example.com:${port}/start`
      );

      app.locals.deliveryRequestFn = (opts) =>
        sendPinnedRequest({ ...opts, address: '127.0.0.1', family: 4 });

      const rawBody = '{"event":"redirect.test"}';
      const ingestRes = await request(app)
        .post(ctx.source.ingestPath)
        .set('Content-Type', 'application/json')
        .set('X-HookRelay-Signature', signPayload(rawBody, ctx.incomingSecret))
        .send(rawBody);

      expect(ingestRes.status).toBe(202);
      expect(ingestRes.body.event.status).toBe('processing');
      expect(redirectedHit).toBe(false);

      const delivery = await Delivery.findOne({ eventId: ingestRes.body.event.id });
      expect(delivery.status).toBe('pending');
      expect(delivery.lastHttpStatus).toBe(302);
      expect(delivery.lastError).toMatch(/redirect/i);
    } finally {
      await closeServer(server);
    }
  });

  it('blocks DNS resolving to private IP via real SSRF pipeline during ingestion', async () => {
    const ctx = await setupSourceWithDestination(
      'ssrf-dns@example.com',
      'https://rebind-check.example.com/hook'
    );

    // Inject ONLY the DNS resolver; safeHttpRequest itself runs unchanged.
    app.locals.deliveryLookup = async () => [{ address: '169.254.169.254', family: 4 }];

    const rawBody = '{"event":"ssrf.test"}';
    const ingestRes = await request(app)
      .post(ctx.source.ingestPath)
      .set('Content-Type', 'application/json')
      .set('X-HookRelay-Signature', signPayload(rawBody, ctx.incomingSecret))
      .send(rawBody);

    expect(ingestRes.status).toBe(202);
    expect(ingestRes.body.event.status).toBe('processing');

    const delivery = await Delivery.findOne({ eventId: ingestRes.body.event.id });
    expect(delivery.status).toBe('pending');
    expect(delivery.lastError).toMatch(/forbidden IP/i);
  });

  it('rejects private, loopback, metadata, and IPv6 literal destination URLs on CRUD creation', async () => {
    const reg = await request(app)
      .post('/api/auth/register')
      .send({ email: 'crud-ssrf@example.com', password: 'password123', name: 'SSRF CRUD' });
    const token = reg.body.token;

    const srcRes = await request(app)
      .post('/api/sources')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Test Source' });

    const forbiddenUrls = [
      'http://localhost:3000/hook',
      'http://127.0.0.1:8080/hook',
      'http://10.0.0.1/hook',
      'http://192.168.1.1/hook',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]/hook',
      'http://[::ffff:127.0.0.1]/hook',
      'http://metadata.google.internal/computeMetadata/v1/',
    ];

    for (const url of forbiddenUrls) {
      const res = await request(app)
        .post('/api/destinations')
        .set('Authorization', `Bearer ${token}`)
        .send({ sourceId: srcRes.body.source.id, name: 'Bad', url });
      expect(res.status).toBe(400);
    }
  });

  it('avoids duplicate Delivery records for the same (eventId, destinationId)', async () => {
    const ctx = await setupSourceWithDestination(
      'dedupe@example.com',
      'https://dedupe.example.com/hook'
    );
    const event = await Event.create({
      userId: ctx.user.id,
      sourceId: ctx.source.id,
      eventType: 'order.created',
      payload: { ok: true },
      rawBody: '{"ok":true}',
    });
    const dest = await Destination.findById(ctx.destination.id);

    const first = await createDeliveriesForEvent(event, [dest]);
    const second = await createDeliveriesForEvent(event, [dest]);

    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(String(first[0]._id)).toBe(String(second[0]._id));
    expect(await Delivery.countDocuments({ eventId: event._id })).toBe(1);
  });
});
