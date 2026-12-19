import Delivery, { DELIVERY_STATUSES } from '../models/Delivery.js';
import { isValidObjectId } from '../utils/validation.js';
import { parsePagination } from '../utils/queryParams.js';

export const listDeliveries = async (req, res, next) => {
  try {
    const pagination = parsePagination(req.query);
    if (pagination.error) {
      return res.status(400).json({ error: pagination.error });
    }

    const filter = { userId: req.userId };

    if (req.query.status !== undefined) {
      if (
        typeof req.query.status !== 'string' ||
        !DELIVERY_STATUSES.includes(req.query.status)
      ) {
        return res.status(400).json({
          error: `status must be one of: ${DELIVERY_STATUSES.join(', ')}`,
        });
      }
      filter.status = req.query.status;
    }

    if (req.query.eventId !== undefined) {
      if (!isValidObjectId(req.query.eventId)) {
        return res.status(400).json({ error: 'Invalid eventId query parameter' });
      }
      filter.eventId = req.query.eventId;
    }

    if (req.query.destinationId !== undefined) {
      if (!isValidObjectId(req.query.destinationId)) {
        return res.status(400).json({ error: 'Invalid destinationId query parameter' });
      }
      filter.destinationId = req.query.destinationId;
    }

    if (req.query.sourceId !== undefined) {
      if (!isValidObjectId(req.query.sourceId)) {
        return res.status(400).json({ error: 'Invalid sourceId query parameter' });
      }
      filter.sourceId = req.query.sourceId;
    }

    const [deliveriesRaw, total] = await Promise.all([
      Delivery.find(filter)
        .sort({ createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .select(
          'sourceId eventId destinationId destinationUrl status attemptCount maxAttempts replayCount lastReplayedAt nextAttemptAt lastHttpStatus lastResponseSnippet lastError lastAttemptAt succeededAt failedAt createdAt updatedAt'
        )
        .populate('eventId', 'eventType status receivedAt')
        .populate('destinationId', 'name isActive'),
      Delivery.countDocuments(filter),
    ]);

    const deliveries = deliveriesRaw.map((delivery) => {
      const eventPop =
        delivery.eventId && typeof delivery.eventId === 'object' && delivery.eventId._id
          ? delivery.eventId
          : null;
      const destPop =
        delivery.destinationId &&
        typeof delivery.destinationId === 'object' &&
        delivery.destinationId._id
          ? delivery.destinationId
          : null;

      return {
        id: delivery._id,
        sourceId: delivery.sourceId,
        eventId: eventPop ? eventPop._id : delivery.eventId,
        event: eventPop
          ? {
              id: eventPop._id,
              eventType: eventPop.eventType,
              status: eventPop.status,
              receivedAt: eventPop.receivedAt,
            }
          : null,
        destinationId: destPop ? destPop._id : delivery.destinationId,
        destination: destPop
          ? {
              id: destPop._id,
              name: destPop.name,
              isActive: destPop.isActive,
            }
          : null,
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
        createdAt: delivery.createdAt,
        updatedAt: delivery.updatedAt,
      };
    });

    return res.json({
      deliveries,
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / pagination.limit),
      },
    });
  } catch (err) {
    return next(err);
  }
};
