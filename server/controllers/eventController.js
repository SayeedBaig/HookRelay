import Event, { EVENT_STATUSES } from '../models/Event.js';
import Delivery from '../models/Delivery.js';
import { isValidObjectId } from '../utils/validation.js';
import { escapeRegex, parsePagination, parseDateParam } from '../utils/queryParams.js';
import { formatDeliverySummary } from '../services/replayService.js';

const formatSourceRef = (source) =>
  source
    ? {
        id: source._id,
        name: source.name,
        slug: source.slug,
        isActive: source.isActive,
      }
    : null;

const headersMapToObject = (headers) => {
  if (!headers) return {};
  if (headers instanceof Map) {
    return Object.fromEntries(headers.entries());
  }
  return typeof headers === 'object' ? { ...headers } : {};
};

export const listEvents = async (req, res, next) => {
  try {
    const pagination = parsePagination(req.query);
    if (pagination.error) {
      return res.status(400).json({ error: pagination.error });
    }

    const filter = { userId: req.userId };

    if (req.query.sourceId !== undefined) {
      if (!isValidObjectId(req.query.sourceId)) {
        return res.status(400).json({ error: 'Invalid sourceId query parameter' });
      }
      filter.sourceId = req.query.sourceId;
    }

    if (req.query.status !== undefined) {
      if (typeof req.query.status !== 'string' || !EVENT_STATUSES.includes(req.query.status)) {
        return res.status(400).json({
          error: `status must be one of: ${EVENT_STATUSES.join(', ')}`,
        });
      }
      filter.status = req.query.status;
    }

    let fromDate = null;
    let toDate = null;

    if (req.query.from !== undefined) {
      const parsedFrom = parseDateParam(req.query.from, 'from');
      if (parsedFrom.error) {
        return res.status(400).json({ error: parsedFrom.error });
      }
      fromDate = parsedFrom.date;
    }

    if (req.query.to !== undefined) {
      const parsedTo = parseDateParam(req.query.to, 'to');
      if (parsedTo.error) {
        return res.status(400).json({ error: parsedTo.error });
      }
      toDate = parsedTo.date;
    }

    if (fromDate && toDate && fromDate > toDate) {
      return res.status(400).json({ error: 'from date must be before or equal to to date' });
    }

    if (fromDate || toDate) {
      filter.receivedAt = {};
      if (fromDate) filter.receivedAt.$gte = fromDate;
      if (toDate) filter.receivedAt.$lte = toDate;
    }

    if (req.query.search !== undefined) {
      if (typeof req.query.search !== 'string') {
        return res.status(400).json({ error: 'search must be a string' });
      }
      const trimmed = req.query.search.trim();
      if (trimmed.length > 150) {
        return res.status(400).json({ error: 'search must not exceed 150 characters' });
      }
      if (trimmed.length > 0) {
        const regex = new RegExp(escapeRegex(trimmed), 'i');
        if (isValidObjectId(trimmed)) {
          filter.$or = [{ _id: trimmed }, { eventType: regex }];
        } else {
          filter.eventType = regex;
        }
      }
    }

    const [eventsRaw, total] = await Promise.all([
      Event.find(filter)
        .sort({ receivedAt: -1, createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .select('sourceId eventType status destinationCount receivedAt createdAt updatedAt')
        .populate('sourceId', 'name slug isActive'),
      Event.countDocuments(filter),
    ]);

    const events = eventsRaw.map((event) => ({
      id: event._id,
      eventType: event.eventType,
      status: event.status,
      destinationCount: event.destinationCount,
      receivedAt: event.receivedAt,
      createdAt: event.createdAt,
      updatedAt: event.updatedAt,
      source: formatSourceRef(event.sourceId),
    }));

    return res.json({
      events,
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

export const getEvent = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid event ID' });
    }

    const event = await Event.findOne({ _id: id, userId: req.userId })
      .select('sourceId eventType payload headers status destinationCount receivedAt createdAt updatedAt')
      .populate('sourceId', 'name slug isActive');

    if (!event) {
      return res.status(404).json({ error: 'Event not found' });
    }

    const deliveriesRaw = await Delivery.find({
      eventId: event._id,
      userId: req.userId,
    })
      .sort({ createdAt: 1 })
      .populate('destinationId', 'name isActive');

    const deliveries = deliveriesRaw.map((delivery) => {
      const destPopulated =
        delivery.destinationId && typeof delivery.destinationId === 'object' && delivery.destinationId._id
          ? delivery.destinationId
          : null;

      return {
        ...formatDeliverySummary(delivery),
        destinationId: destPopulated ? destPopulated._id : delivery.destinationId,
        destination: destPopulated
          ? {
              id: destPopulated._id,
              name: destPopulated.name,
              isActive: destPopulated.isActive,
            }
          : null,
        createdAt: delivery.createdAt,
        updatedAt: delivery.updatedAt,
      };
    });

    return res.json({
      event: {
        id: event._id,
        eventType: event.eventType,
        payload: event.payload,
        headers: headersMapToObject(event.headers),
        status: event.status,
        destinationCount: event.destinationCount,
        receivedAt: event.receivedAt,
        createdAt: event.createdAt,
        updatedAt: event.updatedAt,
        source: formatSourceRef(event.sourceId),
      },
      deliveries,
    });
  } catch (err) {
    return next(err);
  }
};
