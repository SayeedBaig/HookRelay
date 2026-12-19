import Destination from '../models/Destination.js';
import Source from '../models/Source.js';
import { generateOutgoingSecret } from '../utils/secrets.js';
import { isValidObjectId, validateDestinationUrl } from '../utils/validation.js';

const formatDestination = (destination) => ({
  id: destination._id,
  sourceId: destination.sourceId,
  name: destination.name,
  url: destination.url,
  isActive: destination.isActive,
  secretConfigured: true,
  createdAt: destination.createdAt,
  updatedAt: destination.updatedAt,
});

export const createDestination = async (req, res, next) => {
  try {
    const { sourceId, name, url, isActive } = req.body;

    if (!isValidObjectId(sourceId)) {
      return res.status(400).json({ error: 'Valid sourceId is required' });
    }

    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'name is required' });
    }

    const urlCheck = validateDestinationUrl(url);
    if (!urlCheck.valid) {
      return res.status(400).json({ error: urlCheck.error });
    }

    if (isActive !== undefined && typeof isActive !== 'boolean') {
      return res.status(400).json({ error: 'isActive must be a boolean' });
    }

    const source = await Source.findOne({ _id: sourceId, userId: req.userId });
    if (!source) {
      return res.status(404).json({ error: 'Source not found' });
    }

    const outgoingSecret = generateOutgoingSecret();

    const destination = await Destination.create({
      userId: req.userId,
      sourceId: source._id,
      name: name.trim(),
      url: urlCheck.url,
      outgoingSecret,
      isActive: isActive !== undefined ? isActive : true,
    });

    return res.status(201).json({
      destination: formatDestination(destination),
      outgoingSecret,
    });
  } catch (err) {
    if (err.name === 'ValidationError') {
      return res.status(400).json({ error: err.message });
    }
    return next(err);
  }
};

export const listDestinations = async (req, res, next) => {
  try {
    const filter = { userId: req.userId };

    if (req.query.sourceId !== undefined) {
      if (!isValidObjectId(req.query.sourceId)) {
        return res.status(400).json({ error: 'Invalid sourceId query parameter' });
      }
      filter.sourceId = req.query.sourceId;
    }

    const destinations = await Destination.find(filter).sort({ createdAt: -1 });
    return res.json({ destinations: destinations.map(formatDestination) });
  } catch (err) {
    return next(err);
  }
};

export const getDestination = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid destination ID' });
    }

    const destination = await Destination.findOne({ _id: id, userId: req.userId });
    if (!destination) {
      return res.status(404).json({ error: 'Destination not found' });
    }

    return res.json({ destination: formatDestination(destination) });
  } catch (err) {
    return next(err);
  }
};

export const updateDestination = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid destination ID' });
    }

    const { name, url, isActive } = req.body;
    const updates = {};

    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'name must be a non-empty string' });
      }
      updates.name = name.trim();
    }

    if (url !== undefined) {
      const urlCheck = validateDestinationUrl(url);
      if (!urlCheck.valid) {
        return res.status(400).json({ error: urlCheck.error });
      }
      updates.url = urlCheck.url;
    }

    if (isActive !== undefined) {
      if (typeof isActive !== 'boolean') {
        return res.status(400).json({ error: 'isActive must be a boolean' });
      }
      updates.isActive = isActive;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No valid fields provided to update' });
    }

    const destination = await Destination.findOneAndUpdate(
      { _id: id, userId: req.userId },
      { $set: updates },
      { new: true, runValidators: true }
    );

    if (!destination) {
      return res.status(404).json({ error: 'Destination not found' });
    }

    return res.json({ destination: formatDestination(destination) });
  } catch (err) {
    if (err.name === 'ValidationError') {
      return res.status(400).json({ error: err.message });
    }
    return next(err);
  }
};

export const rotateOutgoingSecret = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid destination ID' });
    }

    const outgoingSecret = generateOutgoingSecret();
    const destination = await Destination.findOneAndUpdate(
      { _id: id, userId: req.userId },
      { $set: { outgoingSecret } },
      { new: true }
    );

    if (!destination) {
      return res.status(404).json({ error: 'Destination not found' });
    }

    return res.json({
      destination: formatDestination(destination),
      outgoingSecret,
    });
  } catch (err) {
    return next(err);
  }
};

export const deleteDestination = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid destination ID' });
    }

    const destination = await Destination.findOneAndDelete({
      _id: id,
      userId: req.userId,
    });

    if (!destination) {
      return res.status(404).json({ error: 'Destination not found' });
    }

    return res.json({ message: 'Destination deleted' });
  } catch (err) {
    return next(err);
  }
};
