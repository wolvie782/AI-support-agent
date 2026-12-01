import mongoose from 'mongoose';
import { env, isProduction } from '../config/env';
import { logger } from '../config/logger';

/**
 * Rejecting unknown query operators stops a request body like
 * `{ email: { $ne: null } }` from reaching the driver as an operator.
 */
mongoose.set('sanitizeFilter', true);
mongoose.set('strictQuery', true);
if (!isProduction) mongoose.set('debug', false);

export async function connectDatabase(uri: string = env.MONGODB_URI): Promise<void> {
  mongoose.connection.on('error', (err) => logger.error({ err }, 'mongo connection error'));
  mongoose.connection.on('disconnected', () => logger.warn('mongo disconnected'));
  mongoose.connection.on('reconnected', () => logger.info('mongo reconnected'));

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10_000,
    maxPoolSize: 20,
    minPoolSize: 2,
    retryWrites: true,
  });

  logger.info({ db: mongoose.connection.name }, 'mongo connected');
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.connection.close();
}
