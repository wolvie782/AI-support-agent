import { afterAll, afterEach, beforeAll } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// Must be assigned before any module that reads config is imported, since the
// env schema is parsed once at import time.
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.JWT_ACCESS_SECRET ??= 'test-secret-value-at-least-32-chars-long';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/placeholder';
// Keeps the suite fast; production uses the configured cost factor.
process.env.BCRYPT_ROUNDS = '10';
// No model weights are downloaded and no network is touched, so retrieval
// runs on the lexical index alone. This also exercises the degraded path the
// app falls back to when the embedding model cannot load.
process.env.EMBEDDINGS_ENABLED = 'false';

let mongo: MongoMemoryServer;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  const { connectDatabase } = await import('../src/db/connect');
  await connectDatabase(mongo.getUri());
});

afterEach(async () => {
  // Isolate tests from each other without paying to restart mongod.
  const { collections } = mongoose.connection;
  await Promise.all(Object.values(collections).map((c) => c.deleteMany({})));
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.connection.close();
  await mongo.stop();
});
