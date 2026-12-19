import mongoose from 'mongoose';

export const DELIVERY_STATUSES = ['pending', 'processing', 'succeeded', 'failed'];
export const ATTEMPT_KINDS = ['initial', 'retry', 'manual_replay'];
export const MAX_DELIVERY_ATTEMPTS = 3;

const attemptSchema = new mongoose.Schema(
  {
    attemptNumber: {
      type: Number,
      required: true,
      min: 1,
    },
    kind: {
      type: String,
      enum: ATTEMPT_KINDS,
      default: 'initial',
    },
    attemptedAt: {
      type: Date,
      required: true,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    durationMs: {
      type: Number,
      default: null,
      min: 0,
    },
    status: {
      type: String,
      enum: ['succeeded', 'failed'],
      required: true,
    },
    httpStatus: {
      type: Number,
      default: null,
    },
    responseBodySnippet: {
      type: String,
      default: null,
      maxlength: 1000,
    },
    errorMessage: {
      type: String,
      default: null,
      maxlength: 1000,
    },
  },
  { _id: false }
);

const deliverySchema = new mongoose.Schema(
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
    eventId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
    },
    destinationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Destination',
      required: true,
      index: true,
    },
    destinationUrl: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: DELIVERY_STATUSES,
      default: 'pending',
    },
    attemptCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    maxAttempts: {
      type: Number,
      default: MAX_DELIVERY_ATTEMPTS,
      min: 1,
      max: MAX_DELIVERY_ATTEMPTS,
    },
    nextAttemptAt: {
      type: Date,
      default: Date.now,
    },
    lockedAt: {
      type: Date,
      default: null,
    },
    lockedBy: {
      type: String,
      default: null,
    },
    lastHttpStatus: {
      type: Number,
      default: null,
    },
    lastError: {
      type: String,
      default: null,
    },
    lastResponseSnippet: {
      type: String,
      default: null,
    },
    lastAttemptAt: {
      type: Date,
      default: null,
    },
    succeededAt: {
      type: Date,
      default: null,
    },
    failedAt: {
      type: Date,
      default: null,
    },
    replayCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    lastReplayedAt: {
      type: Date,
      default: null,
    },
    attempts: {
      type: [attemptSchema],
      default: [],
    },
  },
  { timestamps: true }
);

deliverySchema.index({ eventId: 1, destinationId: 1 }, { unique: true });
deliverySchema.index({ status: 1, nextAttemptAt: 1, lockedAt: 1 });
deliverySchema.index({ userId: 1, createdAt: -1 });
deliverySchema.index({ sourceId: 1, status: 1, createdAt: -1 });

export default mongoose.model('Delivery', deliverySchema);
