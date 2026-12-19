import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';

import authRoutes from './routes/auth.js';
import sourceRoutes from './routes/sources.js';
import destinationRoutes from './routes/destinations.js';
import eventRoutes from './routes/events.js';
import deliveryRoutes from './routes/deliveries.js';
import statsRoutes from './routes/stats.js';
import webhookRoutes from './routes/webhooks.js';
import errorMiddleware from './middleware/error.js';

const app = express();

app.use(helmet());
app.use(cors({ origin: process.env.CLIENT_URL || '*' }));

// Mount raw-body webhook ingestion before express.json() so HMAC verification
// runs against the exact wire bytes rather than re-serialized JSON.
app.use('/api/webhooks', webhookRoutes);

app.use(express.json());

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Rate limit for auth endpoints
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50,
  message: { error: 'Too many requests, please try again later' },
});

app.use('/api/auth', authLimiter);
app.use('/api/auth', authRoutes);
app.use('/api/sources', sourceRoutes);
app.use('/api/destinations', destinationRoutes);
app.use('/api/events', eventRoutes);
app.use('/api/deliveries', deliveryRoutes);
app.use('/api/stats', statsRoutes);

app.use(errorMiddleware);

export default app;
