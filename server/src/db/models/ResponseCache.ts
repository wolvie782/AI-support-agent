import mongoose, {
  Schema,
  type HydratedDocument,
  type InferSchemaType,
  type Model,
} from 'mongoose';

/**
 * Support traffic is extremely repetitive: a handful of questions account for
 * most of the volume. Caching the answer against the normalised question plus
 * the exact chunks retrieved for it means those repeats cost no upstream quota
 * at all, which matters a great deal on a free tier capped at 50 requests a
 * day.
 *
 * The retrieved chunk ids are part of the key on purpose. Re-seeding the
 * knowledge base changes them, so a stale answer cannot outlive the
 * documentation it was grounded in.
 */
const responseCacheSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    answer: { type: String, required: true },
    citations: { type: [Schema.Types.Mixed], default: [] },
    model: { type: String, required: true },
    hits: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

responseCacheSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type ResponseCacheAttrs = InferSchemaType<typeof responseCacheSchema> & {
  createdAt: Date;
  updatedAt: Date;
};

export type ResponseCacheDocument = HydratedDocument<ResponseCacheAttrs>;

export const ResponseCache: Model<ResponseCacheAttrs> =
  (mongoose.models.ResponseCache as Model<ResponseCacheAttrs>) ??
  mongoose.model<ResponseCacheAttrs>('ResponseCache', responseCacheSchema);
