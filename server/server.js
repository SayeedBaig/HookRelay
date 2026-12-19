import 'dotenv/config';

import mongoose from 'mongoose';
import app from './app.js';
import { createDeliveryWorker } from './services/deliveryWorker.js';

const PORT = process.env.PORT || 5000;
const REQUIRED_ENV_VARS = ['MONGODB_URI', 'JWT_SECRET'];

function validateEnv() {
  const missing = REQUIRED_ENV_VARS.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(`Missing required environment variable(s): ${missing.join(', ')}`);
  }
}

async function connectDB() {
  await mongoose.connect(process.env.MONGODB_URI, {
    serverSelectionTimeoutMS: 5000,
  });
  console.log('Connected to MongoDB');
}

async function main() {
  validateEnv();
  await connectDB();

  const worker = createDeliveryWorker();

  const server = app.listen(PORT, () => {
    console.log(`Server listening on port ${PORT}`);
    worker.start();
    console.log(`Delivery worker started (${worker.workerId})`);
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down gracefully...`);

    await worker.stop();

    server.close(async () => {
      try {
        await mongoose.connection.close();
        process.exit(0);
      } catch (err) {
        console.error('Error closing MongoDB connection:', err.message);
        process.exit(1);
      }
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Startup error:', err.message);
  process.exit(1);
});
