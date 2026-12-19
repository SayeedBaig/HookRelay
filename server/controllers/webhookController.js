import Source from '../models/Source.js';
import Destination from '../models/Destination.js';
import Event from '../models/Event.js';
import { verifySignature } from '../utils/hmac.js';
import { sanitizeHeaders } from '../utils/headers.js';
import { deliverEventToDestinations } from '../services/deliveryService.js';

const SIGNATURE_HEADER = 'x-hookrelay-signature';
const EVENT_HEADER = 'x-hookrelay-event';
const MAX_EVENT_TYPE_LENGTH = 150;
const SLUG_REGEX = /^[a-z0-9_-]+$/i;

const resolveEventType = (req, payload) => {
  const headerValue = req.get(EVENT_HEADER);
  if (typeof headerValue === 'string' && headerValue.trim()) {
    return headerValue.trim().slice(0, MAX_EVENT_TYPE_LENGTH);
  }

  if (payload && !Array.isArray(payload)) {
    if (typeof payload.type === 'string' && payload.type.trim()) {
      return payload.type.trim().slice(0, MAX_EVENT_TYPE_LENGTH);
    }
    if (typeof payload.event === 'string' && payload.event.trim()) {
      return payload.event.trim().slice(0, MAX_EVENT_TYPE_LENGTH);
    }
  }

  return 'webhook.received';
};

export const ingestWebhook = async (req, res, next) => {
  try {
    const { slug } = req.params;
    if (typeof slug !== 'string' || !SLUG_REGEX.test(slug)) {
      return res.status(400).json({ error: 'Invalid source slug' });
    }

    const signatureHeader = req.headers[SIGNATURE_HEADER];
    if (typeof signatureHeader !== 'string' || !signatureHeader.trim()) {
      return res.status(401).json({ error: 'Missing webhook signature' });
    }

    const source = await Source.findOne({ slug: slug.toLowerCase() }).select(
      '+incomingSecret'
    );
    if (!source) {
      return res.status(404).json({ error: 'Source not found' });
    }

    if (!source.isActive) {
      return res.status(403).json({ error: 'Source is inactive' });
    }

    const rawBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!verifySignature(rawBuffer, signatureHeader, source.incomingSecret)) {
      return res.status(401).json({ error: 'Invalid webhook signature' });
    }

    if (rawBuffer.length === 0) {
      return res.status(400).json({ error: 'Webhook body is required' });
    }

    const rawBody = rawBuffer.toString('utf8');
    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return res.status(400).json({ error: 'Invalid JSON payload' });
    }

    if (payload === null || typeof payload !== 'object') {
      return res
        .status(400)
        .json({ error: 'Payload must be a valid JSON object or array' });
    }

    const activeDestinations = await Destination.find({
      sourceId: source._id,
      userId: source.userId,
      isActive: true,
    }).select('+outgoingSecret');

    const initialStatus =
      activeDestinations.length === 0 ? 'no_destinations' : 'received';
    const eventType = resolveEventType(req, payload);
    const sanitizedHeaders = sanitizeHeaders(req.headers);

    const event = await Event.create({
      userId: source.userId,
      sourceId: source._id,
      eventType,
      payload,
      rawBody,
      headers: sanitizedHeaders,
      status: initialStatus,
      destinationCount: activeDestinations.length,
      receivedAt: new Date(),
    });

    let finalStatus = initialStatus;
    let deliveryCount = 0;

    if (activeDestinations.length > 0) {
      const deliveryOptions = {};
      if (typeof req.app?.locals?.deliveryRequestFn === 'function') {
        deliveryOptions.requestFn = req.app.locals.deliveryRequestFn;
      }
      if (typeof req.app?.locals?.deliveryLookup === 'function') {
        deliveryOptions.lookup = req.app.locals.deliveryLookup;
      }

      const result = await deliverEventToDestinations(
        event,
        activeDestinations,
        deliveryOptions
      );
      finalStatus = result.eventStatus;
      deliveryCount = result.deliveries.length;
    }

    return res.status(202).json({
      event: {
        id: event._id,
        sourceId: event.sourceId,
        eventType: event.eventType,
        status: finalStatus,
        destinationCount: activeDestinations.length,
        deliveryCount,
        receivedAt: event.receivedAt,
      },
    });
  } catch (err) {
    return next(err);
  }
};
