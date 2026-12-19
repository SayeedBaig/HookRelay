import mongoose from 'mongoose';

export const EVENT_STATUSES = [
  'received',
  'no_destinations',
  'processing',
  'delivered',
  'partial_failure',
  'failed',
];

const eventSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    sourceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Source',
      required: true,
    },
    eventType: {
      type: String,
      default: 'webhook.received',
      trim: true,
      maxlength: 150,
    },
    payload: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    rawBody: {
      type: String,
      required: true,
    },
    headers: {
      type: Map,
      of: String,
      default: {},
    },
    status: {
      type: String,
      enum: EVENT_STATUSES,
      default: 'received',
    },
    destinationCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    receivedAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  { timestamps: true }
);

eventSchema.index({ userId: 1, receivedAt: -1 });
eventSchema.index({ sourceId: 1, receivedAt: -1 });
eventSchema.index({ status: 1, receivedAt: -1 });

export default mongoose.model('Event', eventSchema);
