import Source from '../models/Source.js';
import Destination from '../models/Destination.js';
import Event from '../models/Event.js';
import Delivery from '../models/Delivery.js';
import { generateIncomingSecret, generateSourceSlug } from '../utils/secrets.js';
import { isValidObjectId } from '../utils/validation.js';

const formatSource = (source) => ({
  id: source._id,
  name: source.name,
  description: source.description,
  slug: source.slug,
  ingestPath: `/api/webhooks/ingest/${source.slug}`,
  isActive: source.isActive,
  secretConfigured: true,
  createdAt: source.createdAt,
  updatedAt: source.updatedAt,
});

export const createSource = async (req, res, next) => {
  try {
    const { name, description, isActive } = req.body;

    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'name is required' });
    }

    if (description !== undefined && typeof description !== 'string') {
      return res.status(400).json({ error: 'description must be a string' });
    }

    if (isActive !== undefined && typeof isActive !== 'boolean') {
      return res.status(400).json({ error: 'isActive must be a boolean' });
    }

    const incomingSecret = generateIncomingSecret();
    const slug = generateSourceSlug();

    const source = await Source.create({
      userId: req.userId,
      name: name.trim(),
      description: description ? description.trim() : '',
      slug,
      incomingSecret,
      isActive: isActive !== undefined ? isActive : true,
    });

    return res.status(201).json({
      source: formatSource(source),
      incomingSecret,
    });
  } catch (err) {
    if (err.name === 'ValidationError') {
      return res.status(400).json({ error: err.message });
    }
    return next(err);
  }
};

export const listSources = async (req, res, next) => {
  try {
    const sources = await Source.find({ userId: req.userId }).sort({ createdAt: -1 });
    return res.json({ sources: sources.map(formatSource) });
  } catch (err) {
    return next(err);
  }
};

export const getSource = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid source ID' });
    }

    const source = await Source.findOne({ _id: id, userId: req.userId });
    if (!source) {
      return res.status(404).json({ error: 'Source not found' });
    }

    return res.json({ source: formatSource(source) });
  } catch (err) {
    return next(err);
  }
};

export const updateSource = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid source ID' });
    }

    const { name, description, isActive } = req.body;
    const updates = {};

    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'name must be a non-empty string' });
      }
      updates.name = name.trim();
    }

    if (description !== undefined) {
      if (typeof description !== 'string') {
        return res.status(400).json({ error: 'description must be a string' });
      }
      updates.description = description.trim();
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

    const source = await Source.findOneAndUpdate(
      { _id: id, userId: req.userId },
      { $set: updates },
      { new: true, runValidators: true }
    );

    if (!source) {
      return res.status(404).json({ error: 'Source not found' });
    }

    return res.json({ source: formatSource(source) });
  } catch (err) {
    if (err.name === 'ValidationError') {
      return res.status(400).json({ error: err.message });
    }
    return next(err);
  }
};

export const rotateIncomingSecret = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid source ID' });
    }

    const incomingSecret = generateIncomingSecret();
    const source = await Source.findOneAndUpdate(
      { _id: id, userId: req.userId },
      { $set: { incomingSecret } },
      { new: true }
    );

    if (!source) {
      return res.status(404).json({ error: 'Source not found' });
    }

    return res.json({
      source: formatSource(source),
      incomingSecret,
    });
  } catch (err) {
    return next(err);
  }
};

export const deleteSource = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid source ID' });
    }

    const source = await Source.findOneAndDelete({ _id: id, userId: req.userId });
    if (!source) {
      return res.status(404).json({ error: 'Source not found' });
    }

    await Promise.all([
      Destination.deleteMany({ sourceId: source._id, userId: req.userId }),
      Event.deleteMany({ sourceId: source._id, userId: req.userId }),
      Delivery.deleteMany({ sourceId: source._id, userId: req.userId }),
    ]);

    return res.json({ message: 'Source deleted' });
  } catch (err) {
    return next(err);
  }
};
