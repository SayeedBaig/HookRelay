import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { ingestWebhook } from '../controllers/webhookController.js';

const router = Router();

const ingestLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  message: { error: 'Too many webhook requests, please try again later' },
});

router.post(
  '/ingest/:slug',
  ingestLimiter,
  express.raw({ type: () => true, limit: '1mb' }),
  ingestWebhook
);

export default router;
