import mongoose from 'mongoose';
import User from '../models/User.js';
import Source from '../models/Source.js';
import Destination from '../models/Destination.js';
import Event from '../models/Event.js';
import Delivery, { MAX_DELIVERY_ATTEMPTS } from '../models/Delivery.js';
import {
  generateIncomingSecret,
  generateOutgoingSecret,
  generateSourceSlug,
} from '../utils/secrets.js';

const TEST_MONGODB_URI =
  process.env.MONGODB_URI || 'mongodb://localhost:27017/hookrelay-test';

beforeAll(async () => {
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

describe('Mongoose Models', () => {
  async function seedUserAndSource() {
    const user = await User.create({
      email: 'models@example.com',
      passwordHash: 'hashed-password',
      name: 'Models User',
    });
    const source = await Source.create({
      userId: user._id,
      name: 'Stripe',
      slug: generateSourceSlug(),
      incomingSecret: generateIncomingSecret(),
    });
    return { user, source };
  }

  it('hides incomingSecret and outgoingSecret on default queries and keeps them separate', async () => {
    const { user, source } = await seedUserAndSource();
    const destination = await Destination.create({
      userId: user._id,
      sourceId: source._id,
      name: 'Billing Hook',
      url: 'https://example.com/webhooks/billing',
      outgoingSecret: generateOutgoingSecret(),
    });

    const foundSource = await Source.findById(source._id);
    const foundDestination = await Destination.findById(destination._id);
    expect(foundSource.incomingSecret).toBeUndefined();
    expect(foundDestination.outgoingSecret).toBeUndefined();

    const sourceWithSecret = await Source.findById(source._id).select('+incomingSecret');
    const destWithSecret = await Destination.findById(destination._id).select(
      '+outgoingSecret'
    );
    expect(sourceWithSecret.incomingSecret).toMatch(/^whsrc_/);
    expect(destWithSecret.outgoingSecret).toMatch(/^whdst_/);
    expect(sourceWithSecret.incomingSecret).not.toBe(destWithSecret.outgoingSecret);
  });

  it('supports Event with no_destinations status', async () => {
    const { user, source } = await seedUserAndSource();
    const event = await Event.create({
      userId: user._id,
      sourceId: source._id,
      eventType: 'payment.succeeded',
      payload: { id: 'evt_123' },
      rawBody: '{"id":"evt_123"}',
      status: 'no_destinations',
      destinationCount: 0,
    });

    expect(event.status).toBe('no_destinations');
    expect(event.destinationCount).toBe(0);
  });

  it('defaults Delivery maxAttempts to 3 and rejects values above 3', async () => {
    const { user, source } = await seedUserAndSource();
    const destination = await Destination.create({
      userId: user._id,
      sourceId: source._id,
      name: 'Primary',
      url: 'https://example.com/hook',
      outgoingSecret: generateOutgoingSecret(),
    });
    const event = await Event.create({
      userId: user._id,
      sourceId: source._id,
      payload: { ok: true },
      rawBody: '{"ok":true}',
    });

    const delivery = await Delivery.create({
      userId: user._id,
      sourceId: source._id,
      eventId: event._id,
      destinationId: destination._id,
      destinationUrl: destination.url,
    });
    expect(delivery.maxAttempts).toBe(MAX_DELIVERY_ATTEMPTS);
    expect(delivery.maxAttempts).toBe(3);
    expect(delivery.status).toBe('pending');
    expect(delivery.attemptCount).toBe(0);

    await expect(
      Delivery.create({
        userId: user._id,
        sourceId: source._id,
        eventId: new mongoose.Types.ObjectId(),
        destinationId: destination._id,
        destinationUrl: destination.url,
        maxAttempts: 4,
      })
    ).rejects.toThrow();
  });

  it('enforces unique (eventId, destinationId) index on Delivery', async () => {
    const { user, source } = await seedUserAndSource();
    const destination = await Destination.create({
      userId: user._id,
      sourceId: source._id,
      name: 'Primary',
      url: 'https://example.com/hook',
      outgoingSecret: generateOutgoingSecret(),
    });
    const event = await Event.create({
      userId: user._id,
      sourceId: source._id,
      payload: { ok: true },
      rawBody: '{"ok":true}',
    });

    await Delivery.create({
      userId: user._id,
      sourceId: source._id,
      eventId: event._id,
      destinationId: destination._id,
      destinationUrl: destination.url,
    });

    await expect(
      Delivery.create({
        userId: user._id,
        sourceId: source._id,
        eventId: event._id,
        destinationId: destination._id,
        destinationUrl: destination.url,
      })
    ).rejects.toThrow(/duplicate key/i);
  });
});
