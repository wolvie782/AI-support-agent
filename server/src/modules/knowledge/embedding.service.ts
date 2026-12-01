import { env } from '../../config/env';
import { logger } from '../../config/logger';

type FeatureExtractor = (
  input: string,
  options: { pooling: 'mean'; normalize: boolean },
) => Promise<{ data: Float32Array | number[] }>;

let pipelinePromise: Promise<FeatureExtractor | null> | null = null;

/**
 * The model runs in process through onnxruntime, so there is no second API key
 * and no per-query cost. It is loaded lazily and only once: pulling ~23MB of
 * weights at import time would slow every boot, including runs that never
 * embed anything, such as the test suite.
 *
 * A failure here is not fatal. Retrieval falls back to the lexical index,
 * which is degraded but still answers, and the alternative is the whole
 * assistant going down because a model download failed.
 */
async function getExtractor(): Promise<FeatureExtractor | null> {
  if (!env.EMBEDDINGS_ENABLED) return null;

  pipelinePromise ??= (async () => {
    try {
      const { pipeline, env: hfEnv } = await import('@huggingface/transformers');
      hfEnv.cacheDir = env.EMBEDDING_CACHE_DIR;
      hfEnv.allowLocalModels = false;

      logger.info({ model: env.EMBEDDING_MODEL }, 'loading embedding model');
      const extractor = await pipeline('feature-extraction', env.EMBEDDING_MODEL, {
        dtype: 'q8',
      });

      logger.info('embedding model ready');
      return extractor as unknown as FeatureExtractor;
    } catch (err) {
      logger.warn({ err }, 'embedding model unavailable, falling back to lexical retrieval');
      return null;
    }
  })();

  return pipelinePromise;
}

export async function embed(text: string): Promise<number[]> {
  const extractor = await getExtractor();
  if (!extractor) return [];

  try {
    // Mean pooling over token vectors with L2 normalisation, which is what
    // this model family expects for sentence similarity.
    const output = await extractor(text, { pooling: 'mean', normalize: true });
    return Array.from(output.data);
  } catch (err) {
    logger.warn({ err }, 'embedding failed');
    return [];
  }
}

export async function embeddingsAvailable(): Promise<boolean> {
  return (await getExtractor()) !== null;
}

/** Test seam: forces the next call to load again. */
export function resetEmbedderForTests(): void {
  pipelinePromise = null;
}
