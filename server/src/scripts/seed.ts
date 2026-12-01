import { connectDatabase, disconnectDatabase } from '../db/connect';
import { seedKnowledgeBase } from '../modules/knowledge/seed';
import { logger } from '../config/logger';

async function main() {
  await connectDatabase();
  await seedKnowledgeBase();
  await disconnectDatabase();
}

main().catch((err) => {
  logger.fatal({ err }, 'knowledge base seed failed');
  process.exit(1);
});
