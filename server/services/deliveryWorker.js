import crypto from 'crypto';
import Delivery from '../models/Delivery.js';
import Event from '../models/Event.js';
import Destination from '../models/Destination.js';
import { executeDeliveryAttempt, updateEventStatus } from './deliveryService.js';

const DEFAULT_POLL_INTERVAL_MS = 5000;
const DEFAULT_LOCK_TIMEOUT_MS = 60_000;
const DEFAULT_BATCH_SIZE = 10;

export const generateWorkerId = () =>
  `worker_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;

/**
 * Atomically claim the next due pending delivery (or stale processing job left
 * behind by a crashed worker) that has remaining automatic retry attempts.
 */
export const claimNextDelivery = async ({
  workerId = generateWorkerId(),
  lockTimeoutMs = Number(process.env.WORKER_LOCK_TIMEOUT_MS) || DEFAULT_LOCK_TIMEOUT_MS,
  now = new Date(),
} = {}) => {
  const staleBefore = new Date(now.getTime() - lockTimeoutMs);

  return Delivery.findOneAndUpdate(
    {
      $expr: { $lt: ['$attemptCount', '$maxAttempts'] },
      $or: [
        {
          status: 'pending',
          nextAttemptAt: { $lte: now },
          $or: [{ lockedAt: null }, { lockedAt: { $lte: staleBefore } }],
        },
        {
          status: 'processing',
          lockedAt: { $ne: null, $lte: staleBefore },
        },
      ],
    },
    {
      $set: {
        status: 'processing',
        lockedAt: now,
        lockedBy: workerId,
      },
    },
    {
      sort: { nextAttemptAt: 1, createdAt: 1 },
      new: true,
    }
  );
};

/**
 * Recover exhausted deliveries stuck in "processing" after a crash during a
 * manual replay by returning them to "failed" and clearing their lock.
 */
export const recoverStaleReplayLocks = async ({
  lockTimeoutMs = Number(process.env.WORKER_LOCK_TIMEOUT_MS) || DEFAULT_LOCK_TIMEOUT_MS,
  now = new Date(),
} = {}) => {
  const staleBefore = new Date(now.getTime() - lockTimeoutMs);

  const staleDeliveries = await Delivery.find({
    status: 'processing',
    lockedAt: { $ne: null, $lte: staleBefore },
    $expr: { $gte: ['$attemptCount', '$maxAttempts'] },
  }).select('_id eventId');

  if (staleDeliveries.length === 0) {
    return 0;
  }

  const ids = staleDeliveries.map((d) => d._id);
  const result = await Delivery.updateMany(
    {
      _id: { $in: ids },
      status: 'processing',
      lockedAt: { $ne: null, $lte: staleBefore },
    },
    {
      $set: {
        status: 'failed',
        lockedAt: null,
        lockedBy: null,
        failedAt: now,
        lastError: 'Manual replay lock expired before completion',
      },
    }
  );

  const affectedEventIds = [...new Set(staleDeliveries.map((d) => String(d.eventId)))];
  await Promise.all(affectedEventIds.map((eventId) => updateEventStatus(eventId)));

  return result.modifiedCount || 0;
};

/**
 * Process a single already-claimed delivery job and update its parent Event.
 */
export const processClaimedDelivery = async (delivery, options = {}) => {
  const [event, destination] = await Promise.all([
    Event.findById(delivery.eventId),
    Destination.findById(delivery.destinationId).select('+outgoingSecret'),
  ]);

  if (!event) {
    await Delivery.findByIdAndUpdate(delivery._id, {
      $set: {
        status: 'failed',
        nextAttemptAt: null,
        lockedAt: null,
        lockedBy: null,
        failedAt: new Date(),
        lastError: 'Parent event no longer exists',
      },
    });
    return null;
  }

  if (!destination) {
    const failed = await Delivery.findByIdAndUpdate(
      delivery._id,
      {
        $set: {
          status: 'failed',
          nextAttemptAt: null,
          lockedAt: null,
          lockedBy: null,
          failedAt: new Date(),
          lastError: 'Destination no longer exists',
        },
      },
      { new: true }
    );
    await updateEventStatus(event._id);
    return failed;
  }

  if (!destination.isActive) {
    const failed = await Delivery.findByIdAndUpdate(
      delivery._id,
      {
        $set: {
          status: 'failed',
          nextAttemptAt: null,
          lockedAt: null,
          lockedBy: null,
          failedAt: new Date(),
          lastError: 'Destination is inactive',
        },
      },
      { new: true }
    );
    await updateEventStatus(event._id);
    return failed;
  }

  const kind = delivery.attemptCount === 0 ? 'initial' : 'retry';
  const updated = await executeDeliveryAttempt(delivery, event, destination, {
    ...options,
    kind,
    scheduleRetries: true,
    alreadyClaimed: true,
  });

  await updateEventStatus(event._id);
  return updated;
};

/**
 * Claim and process up to batchSize due deliveries from MongoDB.
 */
export const processDueDeliveries = async (options = {}) => {
  const workerId = options.workerId || generateWorkerId();
  const lockTimeoutMs =
    options.lockTimeoutMs ?? (Number(process.env.WORKER_LOCK_TIMEOUT_MS) || DEFAULT_LOCK_TIMEOUT_MS);
  const batchSize =
    options.batchSize ?? (Number(process.env.WORKER_BATCH_SIZE) || DEFAULT_BATCH_SIZE);
  const now = options.now || new Date();

  const recoveredReplays = await recoverStaleReplayLocks({ lockTimeoutMs, now });

  const processed = [];
  for (let i = 0; i < batchSize; i += 1) {
    const claimed = await claimNextDelivery({ workerId, lockTimeoutMs, now });
    if (!claimed) break;
    const result = await processClaimedDelivery(claimed, options);
    if (result) processed.push(result);
  }

  return { workerId, recoveredReplays, processedCount: processed.length, deliveries: processed };
};

/**
 * Create a poll-based persistent delivery worker managed alongside the Express server.
 */
export const createDeliveryWorker = (options = {}) => {
  const workerId = options.workerId || generateWorkerId();
  const pollIntervalMs =
    options.pollIntervalMs ??
    (Number(process.env.WORKER_POLL_INTERVAL_MS) || DEFAULT_POLL_INTERVAL_MS);

  let timer = null;
  let stopped = false;
  let currentTick = null;

  const runTick = async () => {
    if (stopped || currentTick) return;
    currentTick = processDueDeliveries({ ...options, workerId })
      .catch((err) => {
        console.error('Delivery worker tick error:', err.message);
      })
      .finally(() => {
        currentTick = null;
      });
    await currentTick;
  };

  return {
    workerId,
    start() {
      if (timer) return;
      stopped = false;
      timer = setInterval(() => {
        void runTick();
      }, pollIntervalMs);
      if (typeof timer.unref === 'function') {
        timer.unref();
      }
      // Run an immediate sweep on startup so persisted retries don't wait a full interval
      void runTick();
    },
    tick() {
      return runTick();
    },
    async stop() {
      stopped = true;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      if (currentTick) {
        await currentTick;
      }
    },
    isRunning() {
      return timer !== null;
    },
  };
};
