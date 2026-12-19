import request from 'supertest';
import mongoose from 'mongoose';
import app from '../app.js';
import User from '../models/User.js';
import Source from '../models/Source.js';
import Destination from '../models/Destination.js';
import Event from '../models/Event.js';
import Delivery from '../models/Delivery.js';
import { signPayload, verifySignature } from '../utils/hmac.js';
import { sanitizeHeaders } from '../utils/headers.js';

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

async function createSourceViaApi(email = 'ingest@example.com', sourceName = 'Orders') {
  const reg = await request(app)
    .post('/api/auth/register')
    .send({ email, password: 'password123', name: 'Ingest User' });
  const token = reg.body.token;

  const srcRes = await request(app)
    .post('/api/sources')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: sourceName });

  return {
    token,
    user: reg.body.user,
    source: srcRes.body.source,
    incomingSecret: srcRes.body.incomingSecret,
  };
}

describe('HMAC utility', () => {
  it('signs and verifies exact raw payloads', () => {
    const raw = Buffer.from('{  "a": 1, "b":  2 }', 'utf8');
    const secret = 'whsrc_testsecret';
    const sig = signPayload(raw, secret);

    expect(sig).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(verifySignature(raw, sig, secret)).toBe(true);
    // Re-serialized JSON must NOT verify against the raw-body signature
    expect(verifySignature(JSON.stringify(JSON.parse(raw.toString('utf8'))), sig, secret)).toBe(
      false
    );
    expect(verifySignature(raw, sig, 'whsrc_wrongsecret')).toBe(false);
    expect(verifySignature(raw, 'md5=abcd', secret)).toBe(false);
    expect(verifySignature(raw, undefined, secret)).toBe(false);
  });
});

describe('Header sanitization utility', () => {
  it('drops sensitive and unsafe header keys while preserving safe headers', () => {
    const result = sanitizeHeaders({
      'Content-Type': 'application/json',
      'X-HookRelay-Event': 'order.created',
      'X-Request-Id': 'req_123',
      Authorization: 'Bearer secret-token',
      Cookie: 'session=abc',
      'X-API-Key': 'key-123',
      'X-HookRelay-Signature': 'sha256=deadbeef',
      'X-Custom-Secret': 'should-not-store',
      'X-Stripe-Token': 'tok_123',
      'bad.header': 'nope',
      '$operator': 'nope',
    });

    expect(result).toEqual({
      'content-type': 'application/json',
      'x-hookrelay-event': 'order.created',
      'x-request-id': 'req_123',
    });
  });
});

describe('Incoming Webhook Ingestion API', () => {
  it('accepts a valid signature against exact raw body whitespace and stores no_destinations', async () => {
    const { source, incomingSecret } = await createSourceViaApi();
    const rawBody = '{  "event":  "order.created",  "amount": 4999 }\n';
    const signature = signPayload(rawBody, incomingSecret);

    const res = await request(app)
      .post(source.ingestPath)
      .set('Content-Type', 'application/json')
      .set('X-HookRelay-Signature', signature)
      .set('X-Request-Id', 'req_abc')
      .set('Authorization', 'Bearer should-be-stripped')
      .set('Cookie', 'sid=should-be-stripped')
      .set('X-API-Key', 'should-be-stripped')
      .set('X-Custom-Secret', 'should-be-stripped')
      .send(rawBody);

    expect(res.status).toBe(202);
    expect(res.body.event.status).toBe('no_destinations');
    expect(res.body.event.destinationCount).toBe(0);
    expect(res.body.event.eventType).toBe('order.created');
    expect(JSON.stringify(res.body)).not.toContain(incomingSecret);

    const stored = await Event.findById(res.body.event.id);
    expect(stored).not.toBeNull();
    expect(stored.rawBody).toBe(rawBody);
    expect(stored.payload).toEqual({ event: 'order.created', amount: 4999 });
    expect(stored.status).toBe('no_destinations');
    expect(stored.destinationCount).toBe(0);

    const headersObj = Object.fromEntries(stored.headers.entries());
    expect(headersObj['x-request-id']).toBe('req_abc');
    expect(headersObj['content-type']).toBe('application/json');
    expect(headersObj['authorization']).toBeUndefined();
    expect(headersObj['cookie']).toBeUndefined();
    expect(headersObj['x-api-key']).toBeUndefined();
    expect(headersObj['x-custom-secret']).toBeUndefined();
    expect(headersObj['x-hookrelay-signature']).toBeUndefined();
  });

  it('rejects a signature computed over re-serialized JSON when raw bytes differ', async () => {
    const { source, incomingSecret } = await createSourceViaApi('raw@example.com');
    const rawBody = '{   "id": "evt_1",   "ok": true }';
    const reserializedSig = signPayload(JSON.stringify(JSON.parse(rawBody)), incomingSecret);

    const res = await request(app)
      .post(source.ingestPath)
      .set('Content-Type', 'application/json')
      .set('X-HookRelay-Signature', reserializedSig)
      .send(rawBody);

    expect(res.status).toBe(401);
    expect(await Event.countDocuments({})).toBe(0);
  });

  it('rejects missing, invalid, and malformed signatures', async () => {
    const { source, incomingSecret } = await createSourceViaApi('sigs@example.com');
    const rawBody = '{"hello":"world"}';

    const missingRes = await request(app)
      .post(source.ingestPath)
      .set('Content-Type', 'application/json')
      .send(rawBody);
    expect(missingRes.status).toBe(401);

    const wrongSecretRes = await request(app)
      .post(source.ingestPath)
      .set('Content-Type', 'application/json')
      .set('X-HookRelay-Signature', signPayload(rawBody, 'whsrc_wrong'))
      .send(rawBody);
    expect(wrongSecretRes.status).toBe(401);

    const malformedRes = await request(app)
      .post(source.ingestPath)
      .set('Content-Type', 'application/json')
      .set('X-HookRelay-Signature', 'sha256=not-hex')
      .send(rawBody);
    expect(malformedRes.status).toBe(401);

    const tamperedRes = await request(app)
      .post(source.ingestPath)
      .set('Content-Type', 'application/json')
      .set('X-HookRelay-Signature', signPayload(rawBody, incomingSecret))
      .send('{"hello":"tampered"}');
    expect(tamperedRes.status).toBe(401);

    expect(await Event.countDocuments({})).toBe(0);
  });

  it('returns 404 for unknown slug and 403 for inactive source', async () => {
    const { token, source, incomingSecret } = await createSourceViaApi('inactive@example.com');
    const rawBody = '{"ok":true}';

    const unknownRes = await request(app)
      .post('/api/webhooks/ingest/src_doesnotexist')
      .set('Content-Type', 'application/json')
      .set('X-HookRelay-Signature', signPayload(rawBody, incomingSecret))
      .send(rawBody);
    expect(unknownRes.status).toBe(404);

    await request(app)
      .patch(`/api/sources/${source.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ isActive: false });

    const inactiveRes = await request(app)
      .post(source.ingestPath)
      .set('Content-Type', 'application/json')
      .set('X-HookRelay-Signature', signPayload(rawBody, incomingSecret))
      .send(rawBody);
    expect(inactiveRes.status).toBe(403);
    expect(await Event.countDocuments({})).toBe(0);
  });

  it('rejects malformed JSON, empty bodies, non-object JSON, and oversized payloads', async () => {
    const { source, incomingSecret } = await createSourceViaApi('malformed@example.com');

    const badJson = '{invalid json';
    const badJsonRes = await request(app)
      .post(source.ingestPath)
      .set('Content-Type', 'application/json')
      .set('X-HookRelay-Signature', signPayload(badJson, incomingSecret))
      .send(badJson);
    expect(badJsonRes.status).toBe(400);

    const emptyRes = await request(app)
      .post(source.ingestPath)
      .set('Content-Type', 'application/json')
      .set('X-HookRelay-Signature', signPayload('', incomingSecret))
      .send('');
    expect(emptyRes.status).toBe(400);

    const nullJson = 'null';
    const nullRes = await request(app)
      .post(source.ingestPath)
      .set('Content-Type', 'application/json')
      .set('X-HookRelay-Signature', signPayload(nullJson, incomingSecret))
      .send(nullJson);
    expect(nullRes.status).toBe(400);

    const hugeBody = JSON.stringify({ data: 'x'.repeat(1024 * 1024 + 100) });
    const hugeRes = await request(app)
      .post(source.ingestPath)
      .set('Content-Type', 'application/json')
      .set('X-HookRelay-Signature', signPayload(hugeBody, incomingSecret))
      .send(hugeBody);
    expect(hugeRes.status).toBe(413);

    expect(await Event.countDocuments({})).toBe(0);
  });

  it('marks event no_destinations when only inactive destinations exist', async () => {
    const { token, source, incomingSecret } = await createSourceViaApi('onlyinactive@example.com');
    await request(app)
      .post('/api/destinations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sourceId: source.id,
        name: 'Disabled Sink',
        url: 'https://receiver.example.com/disabled',
        isActive: false,
      });

    const rawBody = '{"type":"invoice.paid"}';
    const res = await request(app)
      .post(source.ingestPath)
      .set('Content-Type', 'application/json')
      .set('X-HookRelay-Signature', signPayload(rawBody, incomingSecret))
      .send(rawBody);

    expect(res.status).toBe(202);
    expect(res.body.event.status).toBe('no_destinations');
    expect(res.body.event.destinationCount).toBe(0);
    expect(res.body.event.eventType).toBe('invoice.paid');
  });

  it('persists event and creates deliveries when active destinations exist', async () => {
    const { token, source, incomingSecret } = await createSourceViaApi('active@example.com');
    await request(app)
      .post('/api/destinations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sourceId: source.id,
        name: 'Active Sink 1',
        url: 'https://receiver1.example.com/hook',
        isActive: true,
      });
    await request(app)
      .post('/api/destinations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sourceId: source.id,
        name: 'Active Sink 2',
        url: 'https://receiver2.example.com/hook',
        isActive: true,
      });
    await request(app)
      .post('/api/destinations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sourceId: source.id,
        name: 'Inactive Sink',
        url: 'https://receiver3.example.com/hook',
        isActive: false,
      });

    app.locals.deliveryRequestFn = async () => ({
      ok: true,
      httpStatus: 200,
      responseBodySnippet: 'ok',
      errorMessage: null,
    });

    try {
      const rawBody = '{"id":"evt_99"}';
      const res = await request(app)
        .post(source.ingestPath)
        .set('Content-Type', 'application/json')
        .set('X-HookRelay-Event', 'payment.captured')
        .set('X-HookRelay-Signature', signPayload(rawBody, incomingSecret))
        .send(rawBody);

      expect(res.status).toBe(202);
      expect(res.body.event.status).toBe('delivered');
      expect(res.body.event.destinationCount).toBe(2);
      expect(res.body.event.deliveryCount).toBe(2);
      expect(res.body.event.eventType).toBe('payment.captured');
      expect(await Delivery.countDocuments({})).toBe(2);
    } finally {
      delete app.locals.deliveryRequestFn;
    }
  });
});
