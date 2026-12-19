import Delivery, { MAX_DELIVERY_ATTEMPTS } from '../models/Delivery.js';
import Event from '../models/Event.js';
import { signPayload } from '../utils/hmac.js';
import { safeHttpRequest } from '../utils/ssrf.js';

const MAX_SNIPPET_LENGTH = 1000;
const DEFAULT_RETRY_BASE_DELAY_MS = 10_000;
const DEFAULT_RETRY_MAX_DELAY_MS = 300_000;

/**
 * Compute exponential backoff delay after a failed automatic attempt.
 * attemptNumber 1 -> baseDelay * 2^0, attemptNumber 2 -> baseDelay * 2^1, etc.
 */
export const computeBackoffDelayMs = (
  attemptNumber,
  baseDelayMs = Number(process.env.RETRY_BASE_DELAY_MS) || DEFAULT_RETRY_BASE_DELAY_MS,
  maxDelayMs = Number(process.env.RETRY_MAX_DELAY_MS) || DEFAULT_RETRY_MAX_DELAY_MS
) => {
  const safeAttempt = Math.max(1, Number(attemptNumber) || 1);
  const safeBase = Math.max(0, Number.isFinite(baseDelayMs) ? baseDelayMs : DEFAULT_RETRY_BASE_DELAY_MS);
  const safeMax = Math.max(safeBase, Number.isFinite(maxDelayMs) ? maxDelayMs : DEFAULT_RETRY_MAX_DELAY_MS);
  return Math.min(safeBase * Math.pow(2, safeAttempt - 1), safeMax);
};

/**
 * Derive and persist the parent Event status from all of its Delivery records.
 */
export const updateEventStatus = async (eventId) => {
  const deliveries = await Delivery.find({ eventId }).select('status');

  let status;
  if (deliveries.length === 0) {
    status = 'no_destinations';
  } else {
    let succeeded = 0;
    let failed = 0;
    let inFlight = 0;

    for (const d of deliveries) {
      if (d.status === 'succeeded') succeeded += 1;
      else if (d.status === 'failed') failed += 1;
      else inFlight += 1;
    }

    if (inFlight > 0) {
      status = 'processing';
    } else if (succeeded === deliveries.length) {
      status = 'delivered';
    } else if (failed === deliveries.length) {
      status = 'failed';
    } else {
      status = 'partial_failure';
    }
  }

  await Event.findByIdAndUpdate(eventId, { $set: { status } });
  return status;
};

/**
 * Create one Delivery document per active destination, deduplicated by the
 * unique (eventId, destinationId) index.
 */
export const createDeliveriesForEvent = async (event, destinations) => {
  if (!Array.isArray(destinations) || destinations.length === 0) {
    return [];
  }

  const deliveries = [];
  for (const destination of destinations) {
    const delivery = await Delivery.findOneAndUpdate(
      { eventId: event._id, destinationId: destination._id },
      {
        $setOnInsert: {
          userId: event.userId,
          sourceId: event.sourceId,
          eventId: event._id,
          destinationId: destination._id,
          destinationUrl: destination.url,
          status: 'pending',
          attemptCount: 0,
          maxAttempts: MAX_DELIVERY_ATTEMPTS,
          nextAttemptAt: new Date(),
        },
      },
      { upsert: true, new: true }
    );
    deliveries.push(delivery);
  }

  return deliveries;
};

/**
 * Build outgoing webhook headers and sign the exact rawBody using the
 * destination's separate outgoingSecret.
 */
export const buildOutgoingHeaders = (event, delivery, destination) => {
  const signature = signPayload(event.rawBody, destination.outgoingSecret);
  const timestamp = Math.floor(Date.now() / 1000).toString();

  return {
    'Content-Type': 'application/json',
    'User-Agent': 'HookRelay-Webhook/1.0',
    'X-HookRelay-Event': event.eventType,
    'X-HookRelay-Event-Id': String(event._id),
    'X-HookRelay-Delivery-Id': String(delivery._id),
    'X-HookRelay-Timestamp': timestamp,
    'X-HookRelay-Signature': signature,
  };
};

/**
 * Execute a single delivery attempt (initial, retry, or manual_replay) against
 * one destination and persist the outcome, timing, and retry schedule.
 * Never logs signing secrets or response bodies.
 */
export const executeDeliveryAttempt = async (
  delivery,
  event,
  destination,
  options = {}
) => {
  const requestFn = options.requestFn || safeHttpRequest;
  const timeoutMs =
    options.timeoutMs ?? (Number(process.env.DELIVERY_TIMEOUT_MS) || 5000);
  const kind = options.kind || 'initial';
  const isManualReplay = kind === 'manual_replay';
  const scheduleRetries =
    options.scheduleRetries !== undefined ? options.scheduleRetries : !isManualReplay;
  const alreadyClaimed = Boolean(options.alreadyClaimed);

  const maxAttempts = delivery.maxAttempts || MAX_DELIVERY_ATTEMPTS;
  const nextAutoAttemptCount = isManualReplay
    ? delivery.attemptCount
    : delivery.attemptCount + 1;
  const attemptNumber = (delivery.attempts?.length || 0) + 1;
  const attemptedAt = new Date();
  const startMs = Date.now();

  if (!alreadyClaimed) {
    await Delivery.findByIdAndUpdate(delivery._id, {
      $set: { status: 'processing', lastAttemptAt: attemptedAt },
    });
  } else {
    await Delivery.findByIdAndUpdate(delivery._id, {
      $set: { lastAttemptAt: attemptedAt },
    });
  }

  let outcome;
  try {
    const headers = buildOutgoingHeaders(event, delivery, destination);
    outcome = await requestFn({
      url: destination.url,
      method: 'POST',
      headers,
      body: event.rawBody,
      timeoutMs,
      ...(options.lookup ? { lookup: options.lookup } : {}),
    });
  } catch (err) {
    outcome = {
      ok: false,
      httpStatus: null,
      responseBodySnippet: null,
      errorMessage: (err?.message || 'Outbound delivery failed').slice(
        0,
        MAX_SNIPPET_LENGTH
      ),
    };
  }

  const completedAt = new Date();
  const durationMs = Math.max(0, Date.now() - startMs);
  const succeeded = Boolean(outcome && outcome.ok);
  const httpStatus = outcome?.httpStatus ?? null;
  const responseBodySnippet = outcome?.responseBodySnippet
    ? String(outcome.responseBodySnippet).slice(0, MAX_SNIPPET_LENGTH)
    : null;
  const errorMessage = succeeded
    ? null
    : (outcome?.errorMessage || 'Delivery failed').slice(0, MAX_SNIPPET_LENGTH);

  const attemptRecord = {
    attemptNumber,
    kind,
    attemptedAt,
    completedAt,
    durationMs,
    status: succeeded ? 'succeeded' : 'failed',
    httpStatus,
    responseBodySnippet,
    errorMessage,
  };

  let nextStatus;
  let nextAttemptAt = null;
  let succeededAt = delivery.succeededAt || null;
  let failedAt = delivery.failedAt || null;

  if (succeeded) {
    nextStatus = 'succeeded';
    nextAttemptAt = null;
    succeededAt = completedAt;
    failedAt = null;
  } else if (scheduleRetries && !isManualReplay && nextAutoAttemptCount < maxAttempts) {
    const delayMs = computeBackoffDelayMs(
      nextAutoAttemptCount,
      options.retryBaseDelayMs,
      options.retryMaxDelayMs
    );
    nextStatus = 'pending';
    nextAttemptAt = new Date(completedAt.getTime() + delayMs);
    failedAt = null;
  } else {
    nextStatus = 'failed';
    nextAttemptAt = null;
    failedAt = completedAt;
  }

  const updateFields = {
    status: nextStatus,
    attemptCount: nextAutoAttemptCount,
    nextAttemptAt,
    lastHttpStatus: httpStatus,
    lastError: errorMessage,
    lastResponseSnippet: responseBodySnippet,
    lastAttemptAt: attemptedAt,
    lockedAt: null,
    lockedBy: null,
    succeededAt,
    failedAt,
  };

  const updatedDelivery = await Delivery.findByIdAndUpdate(
    delivery._id,
    {
      $set: updateFields,
      $push: { attempts: attemptRecord },
    },
    { new: true }
  );

  return updatedDelivery;
};

/**
 * Create delivery records for all active destinations, execute the initial
 * delivery attempt (persisting retry schedules for failures), and update the
 * parent Event status.
 */
export const deliverEventToDestinations = async (
  event,
  destinations,
  options = {}
) => {
  if (!Array.isArray(destinations) || destinations.length === 0) {
    await Event.findByIdAndUpdate(event._id, {
      $set: { status: 'no_destinations', destinationCount: 0 },
    });
    return { eventStatus: 'no_destinations', deliveries: [] };
  }

  await Event.findByIdAndUpdate(event._id, {
    $set: { status: 'processing', destinationCount: destinations.length },
  });

  const deliveries = await createDeliveriesForEvent(event, destinations);
  const destMap = new Map(destinations.map((d) => [String(d._id), d]));

  const updatedDeliveries = await Promise.all(
    deliveries.map((delivery) => {
      const destination = destMap.get(String(delivery.destinationId));
      return executeDeliveryAttempt(delivery, event, destination, options);
    })
  );

  const eventStatus = await updateEventStatus(event._id);
  return { eventStatus, deliveries: updatedDeliveries };
};
