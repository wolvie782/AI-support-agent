import mongoose, {
  Schema,
  type HydratedDocument,
  type InferSchemaType,
  type Model,
} from 'mongoose';

const citationSchema = new Schema(
  {
    chunkId: { type: String, required: true },
    title: { type: String, required: true },
    section: { type: String, default: '' },
    source: { type: String, required: true },
    snippet: { type: String, required: true },
    score: { type: Number, required: true },
  },
  { _id: false },
);

const messageSchema = new Schema(
  {
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true },
    // Denormalised from the conversation so ownership can be enforced in the
    // same query that fetches the row, with no lookup and no second check that
    // a future caller might forget.
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },

    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true, maxlength: 20_000 },
    citations: { type: [citationSchema], default: [] },
    partial: { type: Boolean, default: false },

    model: { type: String, default: null },
    tokensIn: { type: Number, default: null },
    tokensOut: { type: Number, default: null },
    latencyMs: { type: Number, default: null },
    costUsd: { type: Number, default: null },
    finishReason: { type: String, default: null },
    servedFromCache: { type: Boolean, default: false },

    feedback: { type: String, enum: ['up', 'down', null], default: null },

    // Set only on the user turn. The sparse unique index below is what makes
    // a retried send idempotent, atomically, rather than a read-then-write
    // check that two concurrent requests can both pass.
    idempotencyKey: { type: String, default: null },
  },
  { timestamps: true },
);

messageSchema.index(
  { userId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);

messageSchema.index({ conversationId: 1, createdAt: 1 });
// Backs the per-user daily quota count and the admin usage aggregations.
messageSchema.index({ userId: 1, createdAt: -1 });

export type MessageAttrs = InferSchemaType<typeof messageSchema> & {
  createdAt: Date;
  updatedAt: Date;
};

export type MessageDocument = HydratedDocument<MessageAttrs>;

export const Message: Model<MessageAttrs> =
  (mongoose.models.Message as Model<MessageAttrs>) ??
  mongoose.model<MessageAttrs>('Message', messageSchema);
