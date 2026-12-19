import { isValidObjectId } from '../utils/validation.js';
import {
  replayFailedDeliveriesForEvent,
  replaySingleDelivery,
} from '../services/replayService.js';

const getDeliveryOptions = (req) => {
  const options = {};
  if (typeof req.app?.locals?.deliveryRequestFn === 'function') {
    options.requestFn = req.app.locals.deliveryRequestFn;
  }
  if (typeof req.app?.locals?.deliveryLookup === 'function') {
    options.lookup = req.app.locals.deliveryLookup;
  }
  return options;
};

export const replayEvent = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid event ID' });
    }

    const result = await replayFailedDeliveriesForEvent(
      id,
      req.userId,
      getDeliveryOptions(req)
    );

    if (result.error) {
      return res.status(result.status).json({ error: result.error });
    }

    return res.status(result.status).json(result.data);
  } catch (err) {
    return next(err);
  }
};

export const replayDelivery = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid delivery ID' });
    }

    const result = await replaySingleDelivery(
      id,
      req.userId,
      getDeliveryOptions(req)
    );

    if (result.error) {
      return res.status(result.status).json({ error: result.error });
    }

    return res.status(result.status).json(result.data);
  } catch (err) {
    return next(err);
  }
};
