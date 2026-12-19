import crypto from 'crypto';
import Delivery from '../models/Delivery.js';
import Event from '../models/Event.js';
import Destination from '../models/Destination.js';
import { executeDeliveryAttempt, updateEventStatus } from './deliveryService.js';

const generateReplayLockId = () =>
  `replay_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;

export const formatDeliverySummary = (delivery) => ({
  id: delivery._id,
  eventId: delivery.eventId,
  destinationId: delivery.destinationId,
  destinationUrl: delivery.destinationUrl,
  status: delivery.status,
  attemptCount: delivery.attemptCount,
  maxAttempts: delivery.maxAttempts,
  automaticRetriesExhausted:
    delivery.attemptCount >= delivery.maxAttempts && delivery.status !== 'succeeded',
  replayCount: delivery.replayCount,
  lastReplayedAt: delivery.lastReplayedAt,
  nextAttemptAt: delivery.nextAttemptAt,
  lastHttpStatus: delivery.lastHttpStatus,
  lastResponseSnippet: delivery.lastResponseSnippet,
  lastError: delivery.lastError,
  lastAttemptAt: delivery.lastAttemptAt,
  succeededAt: delivery.succeededAt,
  failedAt: delivery.failedAt,
  attempts: delivery.attempts,
});

const executeClaimedReplay = async (claimedDelivery, event, options = {}) => {
  const destination = await Destination.findById(claimedDelivery.destinationId).select(
    '+outgoingSecret'
  );

  if (!destination) {
    const now = new Date();
    const attemptNumber = (claimedDelivery.attempts?.length || 0) + 1;
    return Delivery.findByIdAndUpdate(
      claimedDelivery._id,
      {
        $set: {
          status: 'failed',
          nextAttemptAt: null,
          lockedAt: null,
          lockedBy: null,
          failedAt: now,
          lastAttemptAt: now,
          lastHttpStatus: null,
          lastError: 'Destination no longer exists',
        },
        $push: {
          attempts: {
            attemptNumber,
            kind: 'manual_replay',
            attemptedAt: now,
            completedAt: now,
            durationMs: 0,
            status: 'failed',
            httpStatus: null,
            responseBodySnippet: null,
            errorMessage: 'Destination no longer exists',
          },
        },
      },
      { new: true }
    );
  }

  return executeDeliveryAttempt(claimedDelivery, event, destination, {
    ...options,
    kind: 'manual_replay',
    scheduleRetries: false,
    alreadyClaimed: true,
  });
};

/**
 * Atomically claim and manually replay all currently failed deliveries for an event.
 * Never touches succeeded, pending, or processing deliveries.
 */
export const replayFailedDeliveriesForEvent = async (eventId, userId, options = {}) => {
  const event = await Event.findOne({ _id: eventId, userId });
  if (!event) {
    return { status: 404, error: 'Event not found' };
  }

  const deliveries = await Delivery.find({ eventId: event._id, userId });
  if (deliveries.length === 0) {
    return { status: 409, error: 'Event has no deliveries to replay' };
  }

  const failedCandidates = deliveries.filter((d) => d.status === 'failed');
  const inFlightCount = deliveries.filter(
    (d) => d.status === 'pending' || d.status === 'processing'
  ).length;

  if (failedCandidates.length === 0) {
    if (inFlightCount > 0) {
      return {
        status: 409,
        error: 'Delivery or replay is already in progress',
      };
    }
    return {
      status: 409,
      error: 'No failed destinations to replay',
    };
  }

  const lockId = generateReplayLockId();
  const now = new Date();
  const claimed = [];

  for (const candidate of failedCandidates) {
    const doc = await Delivery.findOneAndUpdate(
      { _id: candidate._id, userId, status: 'failed' },
      {
        $set: {
          status: 'processing',
          lockedAt: now,
          lockedBy: lockId,
          lastReplayedAt: now,
          nextAttemptAt: null,
        },
        $inc: { replayCount: 1 },
      },
      { new: true }
    );
    if (doc) claimed.push(doc);
  }

  if (claimed.length === 0) {
    return {
      status: 409,
      error: 'Replay already in progress for failed destinations',
    };
  }

  // Mark event as processing while manual replays execute
  await updateEventStatus(event._id);

  const replayed = await Promise.all(
    claimed.map((doc) => executeClaimedReplay(doc, event, options))
  );

  const eventStatus = await updateEventStatus(event._id);
  const skippedCount = deliveries.length - replayed.length;

  return {
    status: 200,
    data: {
      eventId: event._id,
      eventStatus,
      replayedCount: replayed.length,
      skippedCount,
      deliveries: replayed.map(formatDeliverySummary),
    },
  };
};

/**
 * Atomically claim and manually replay a single failed delivery owned by userId.
 */
export const replaySingleDelivery = async (deliveryId, userId, options = {}) => {
  const existing = await Delivery.findOne({ _id: deliveryId, userId }).select(
    'eventId status'
  );
  if (!existing) {
    return { status: 404, error: 'Delivery not found' };
  }

  if (existing.status === 'succeeded') {
    return { status: 409, error: 'Only failed deliveries can be replayed' };
  }

  if (existing.status === 'pending' || existing.status === 'processing') {
    return { status: 409, error: 'Delivery or replay is already in progress' };
  }

  const event = await Event.findOne({ _id: existing.eventId, userId });
  if (!event) {
    return { status: 404, error: 'Parent event not found' };
  }

  const now = new Date();
  const claimed = await Delivery.findOneAndUpdate(
    { _id: deliveryId, userId, status: 'failed' },
    {
      $set: {
        status: 'processing',
        lockedAt: now,
        lockedBy: generateReplayLockId(),
        lastReplayedAt: now,
        nextAttemptAt: null,
      },
      $inc: { replayCount: 1 },
    },
    { new: true }
  );

  if (!claimed) {
    return { status: 409, error: 'Delivery or replay is already in progress' };
  }

  await updateEventStatus(event._id);

  const updated = await executeClaimedReplay(claimed, event, options);
  const eventStatus = await updateEventStatus(event._id);

  return {
    status: 200,
    data: {
      eventStatus,
      delivery: formatDeliverySummary(updated),
    },
  };
};
