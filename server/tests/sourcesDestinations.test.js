import request from 'supertest';
import mongoose from 'mongoose';
import app from '../app.js';
import User from '../models/User.js';
import Source from '../models/Source.js';
import Destination from '../models/Destination.js';
import Event from '../models/Event.js';
import Delivery from '../models/Delivery.js';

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

async function registerUser(email, name = 'Test User') {
  const res = await request(app)
    .post('/api/auth/register')
    .send({ email, password: 'password123', name });
  return { token: res.body.token, user: res.body.user };
}

describe('Sources & Destinations CRUD APIs', () => {
  it('requires authentication on sources and destinations endpoints', async () => {
    const sRes = await request(app).get('/api/sources');
    const dRes = await request(app).get('/api/destinations');
    expect(sRes.status).toBe(401);
    expect(dRes.status).toBe(401);
  });

  it('creates, lists, reads, updates, and rotates secret for a source without leaking secret on reads', async () => {
    const { token } = await registerUser('owner@example.com');

    const createRes = await request(app)
      .post('/api/sources')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Stripe Production', description: 'Billing events' });

    expect(createRes.status).toBe(201);
    expect(createRes.body.incomingSecret).toMatch(/^whsrc_/);
    expect(createRes.body.source.slug).toMatch(/^src_/);
    expect(createRes.body.source.ingestPath).toBe(
      `/api/webhooks/ingest/${createRes.body.source.slug}`
    );
    expect(createRes.body.source.incomingSecret).toBeUndefined();

    const sourceId = createRes.body.source.id;
    const originalSecret = createRes.body.incomingSecret;

    const listRes = await request(app)
      .get('/api/sources')
      .set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.sources).toHaveLength(1);
    expect(listRes.body.sources[0].incomingSecret).toBeUndefined();

    const getRes = await request(app)
      .get(`/api/sources/${sourceId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.source.incomingSecret).toBeUndefined();

    const patchRes = await request(app)
      .patch(`/api/sources/${sourceId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Stripe Updated', isActive: false });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.source.name).toBe('Stripe Updated');
    expect(patchRes.body.source.isActive).toBe(false);

    const rotateRes = await request(app)
      .post(`/api/sources/${sourceId}/rotate-secret`)
      .set('Authorization', `Bearer ${token}`);
    expect(rotateRes.status).toBe(200);
    expect(rotateRes.body.incomingSecret).toMatch(/^whsrc_/);
    expect(rotateRes.body.incomingSecret).not.toBe(originalSecret);
  });

  it('rejects invalid source inputs and malformed IDs', async () => {
    const { token } = await registerUser('validate@example.com');

    const missingName = await request(app)
      .post('/api/sources')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(missingName.status).toBe(400);

    const badId = await request(app)
      .get('/api/sources/not-an-id')
      .set('Authorization', `Bearer ${token}`);
    expect(badId.status).toBe(400);

    // 12-char non-hex string passes mongoose.Types.ObjectId.isValid() but must be rejected
    const twelveCharId = await request(app)
      .get('/api/sources/not-an-id-12')
      .set('Authorization', `Bearer ${token}`);
    expect(twelveCharId.status).toBe(400);

    const twelveCharDestId = await request(app)
      .get('/api/destinations/not-an-id-12')
      .set('Authorization', `Bearer ${token}`);
    expect(twelveCharDestId.status).toBe(400);

    const created = await request(app)
      .post('/api/sources')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Immutable Test' });
    const immutablePatch = await request(app)
      .patch(`/api/sources/${created.body.source.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ incomingSecret: 'evil', slug: 'evil-slug' });
    expect(immutablePatch.status).toBe(400);
  });

  it('creates destinations with separate outgoing secrets and filters by sourceId', async () => {
    const { token } = await registerUser('dest@example.com');

    const srcA = await request(app)
      .post('/api/sources')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Source A' });
    const srcB = await request(app)
      .post('/api/sources')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Source B' });

    const destRes = await request(app)
      .post('/api/destinations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sourceId: srcA.body.source.id,
        name: 'Webhook Sink',
        url: 'https://receiver.example.com/webhooks',
      });

    expect(destRes.status).toBe(201);
    expect(destRes.body.outgoingSecret).toMatch(/^whdst_/);
    expect(destRes.body.outgoingSecret).not.toBe(srcA.body.incomingSecret);
    expect(destRes.body.destination.outgoingSecret).toBeUndefined();

    const destId = destRes.body.destination.id;
    const origOutSecret = destRes.body.outgoingSecret;

    const filterA = await request(app)
      .get(`/api/destinations?sourceId=${srcA.body.source.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(filterA.status).toBe(200);
    expect(filterA.body.destinations).toHaveLength(1);
    expect(filterA.body.destinations[0].outgoingSecret).toBeUndefined();

    const filterB = await request(app)
      .get(`/api/destinations?sourceId=${srcB.body.source.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(filterB.status).toBe(200);
    expect(filterB.body.destinations).toHaveLength(0);

    const rotateRes = await request(app)
      .post(`/api/destinations/${destId}/rotate-secret`)
      .set('Authorization', `Bearer ${token}`);
    expect(rotateRes.status).toBe(200);
    expect(rotateRes.body.outgoingSecret).toMatch(/^whdst_/);
    expect(rotateRes.body.outgoingSecret).not.toBe(origOutSecret);

    // Source incoming secret remains unchanged
    const srcAfter = await Source.findById(srcA.body.source.id).select('+incomingSecret');
    expect(srcAfter.incomingSecret).toBe(srcA.body.incomingSecret);
  });

  it('rejects invalid destination URLs', async () => {
    const { token } = await registerUser('url@example.com');
    const src = await request(app)
      .post('/api/sources')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Source' });

    const ftpRes = await request(app)
      .post('/api/destinations')
      .set('Authorization', `Bearer ${token}`)
      .send({ sourceId: src.body.source.id, name: 'FTP', url: 'ftp://example.com/hook' });
    expect(ftpRes.status).toBe(400);

    const credsRes = await request(app)
      .post('/api/destinations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sourceId: src.body.source.id,
        name: 'Creds',
        url: 'https://user:pass@example.com/hook',
      });
    expect(credsRes.status).toBe(400);

    const badUrlRes = await request(app)
      .post('/api/destinations')
      .set('Authorization', `Bearer ${token}`)
      .send({ sourceId: src.body.source.id, name: 'Bad', url: 'not-a-url' });
    expect(badUrlRes.status).toBe(400);

    const longUrl = `https://example.com/${'a'.repeat(2050)}`;
    const tooLongRes = await request(app)
      .post('/api/destinations')
      .set('Authorization', `Bearer ${token}`)
      .send({ sourceId: src.body.source.id, name: 'Long', url: longUrl });
    expect(tooLongRes.status).toBe(400);
  });

  it('enforces user ownership isolation across sources and destinations', async () => {
    const alice = await registerUser('alice@example.com', 'Alice');
    const bob = await registerUser('bob@example.com', 'Bob');

    const src = await request(app)
      .post('/api/sources')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ name: 'Alice Source' });
    const dest = await request(app)
      .post('/api/destinations')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        sourceId: src.body.source.id,
        name: 'Alice Dest',
        url: 'https://alice.example.com/hook',
      });

    const bobGetSrc = await request(app)
      .get(`/api/sources/${src.body.source.id}`)
      .set('Authorization', `Bearer ${bob.token}`);
    expect(bobGetSrc.status).toBe(404);

    const bobAttachDest = await request(app)
      .post('/api/destinations')
      .set('Authorization', `Bearer ${bob.token}`)
      .send({
        sourceId: src.body.source.id,
        name: 'Hijack',
        url: 'https://bob.example.com/hook',
      });
    expect(bobAttachDest.status).toBe(404);

    const bobGetDest = await request(app)
      .get(`/api/destinations/${dest.body.destination.id}`)
      .set('Authorization', `Bearer ${bob.token}`);
    expect(bobGetDest.status).toBe(404);

    const bobDelDest = await request(app)
      .delete(`/api/destinations/${dest.body.destination.id}`)
      .set('Authorization', `Bearer ${bob.token}`);
    expect(bobDelDest.status).toBe(404);
  });

  it('preserves delivery history when deleting a destination and cascades on source delete', async () => {
    const { token, user } = await registerUser('cascade@example.com');

    const srcRes = await request(app)
      .post('/api/sources')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Cascade Source' });
    const sourceId = srcRes.body.source.id;

    const destRes = await request(app)
      .post('/api/destinations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sourceId,
        name: 'Cascade Dest',
        url: 'https://sink.example.com/hook',
      });
    const destId = destRes.body.destination.id;

    const event = await Event.create({
      userId: user.id,
      sourceId,
      payload: { test: true },
      rawBody: '{"test":true}',
    });
    const delivery = await Delivery.create({
      userId: user.id,
      sourceId,
      eventId: event._id,
      destinationId: destId,
      destinationUrl: 'https://sink.example.com/hook',
    });

    const delDest = await request(app)
      .delete(`/api/destinations/${destId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delDest.status).toBe(200);
    expect(await Delivery.findById(delivery._id)).not.toBeNull();

    const delSrc = await request(app)
      .delete(`/api/sources/${sourceId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delSrc.status).toBe(200);
    expect(await Destination.countDocuments({ sourceId })).toBe(0);
    expect(await Event.countDocuments({ sourceId })).toBe(0);
    expect(await Delivery.countDocuments({ sourceId })).toBe(0);
  });
});
