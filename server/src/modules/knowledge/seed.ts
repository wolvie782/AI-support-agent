import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { logger } from '../../config/logger';
import { KnowledgeChunk } from '../../db/models/KnowledgeChunk';
import { chunkMarkdown, tokenize } from './chunker';
import { embed } from './embedding.service';
import { invalidateCorpusCache } from './retrieval.service';

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), 'data');

function titleFromMarkdown(markdown: string, fallback: string): string {
  return /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim() ?? fallback;
}

export interface SeedResult {
  documents: number;
  chunks: number;
  embedded: number;
}

/**
 * Re-runnable. Each chunk is keyed by a checksum of its text, so an unchanged
 * document is skipped and its embedding is not recomputed. Only what actually
 * changed costs anything, which keeps container startup cheap.
 */
export async function seedKnowledgeBase(dataDir = DATA_DIR): Promise<SeedResult> {
  const files = (await readdir(dataDir)).filter((f) => f.endsWith('.md'));
  const result: SeedResult = { documents: 0, chunks: 0, embedded: 0 };
  const seenChecksums: string[] = [];

  for (const file of files) {
    const markdown = await readFile(join(dataDir, file), 'utf8');
    const docId = file.replace(/\.md$/, '');
    const title = titleFromMarkdown(markdown, docId);
    result.documents += 1;

    for (const chunk of chunkMarkdown(markdown)) {
      const checksum = createHash('sha256')
        .update(`${docId}:${chunk.content}`)
        .digest('hex')
        .slice(0, 32);

      seenChecksums.push(checksum);
      result.chunks += 1;

      const existing = await KnowledgeChunk.findOne({ checksum });
      if (existing?.embedding.length) continue;

      const embedding = await embed(chunk.content);
      if (embedding.length) result.embedded += 1;

      await KnowledgeChunk.updateOne(
        { checksum },
        {
          $set: {
            docId,
            title,
            source: file,
            section: chunk.section,
            content: chunk.content,
            tokens: tokenize(chunk.content),
            embedding,
            checksum,
          },
        },
        { upsert: true },
      );
    }
  }

  // Chunks whose source text was edited or removed would otherwise linger and
  // keep being retrieved, so anything not seen in this pass is dropped.
  const removed = await KnowledgeChunk.deleteMany({
    checksum: mongoose.trusted({ $nin: seenChecksums }),
  });
  invalidateCorpusCache();

  logger.info({ ...result, removed: removed.deletedCount }, 'knowledge base seeded');
  return result;
}
