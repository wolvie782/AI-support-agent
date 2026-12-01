import mongoose, {
  Schema,
  type HydratedDocument,
  type InferSchemaType,
  type Model,
} from 'mongoose';

/**
 * Embeddings are stored as plain number arrays and scored in process. The
 * corpus is a few dozen chunks, so a full scan costs well under a millisecond
 * and the app keeps working against the bundled local mongo with no Atlas
 * account and no vector index to build. Atlas Vector Search is the swap to
 * make when the corpus outgrows memory, not before.
 */
const knowledgeChunkSchema = new Schema(
  {
    docId: { type: String, required: true, index: true },
    title: { type: String, required: true },
    source: { type: String, required: true },
    section: { type: String, default: '' },
    content: { type: String, required: true },
    /** Empty when the embedding model was unavailable; retrieval then leans on the lexical score. */
    embedding: { type: [Number], default: [] },
    /** Lowercased tokens kept alongside the text so BM25 does not re-tokenise on every query. */
    tokens: { type: [String], default: [] },
    checksum: { type: String, required: true },
  },
  { timestamps: true },
);

export type KnowledgeChunkAttrs = InferSchemaType<typeof knowledgeChunkSchema> & {
  createdAt: Date;
  updatedAt: Date;
};

export type KnowledgeChunkDocument = HydratedDocument<KnowledgeChunkAttrs>;

export const KnowledgeChunk: Model<KnowledgeChunkAttrs> =
  (mongoose.models.KnowledgeChunk as Model<KnowledgeChunkAttrs>) ??
  mongoose.model<KnowledgeChunkAttrs>('KnowledgeChunk', knowledgeChunkSchema);
