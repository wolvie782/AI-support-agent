import mongoose, {
  Schema,
  type HydratedDocument,
  type InferSchemaType,
  type Model,
} from 'mongoose';

const conversationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    status: {
      type: String,
      enum: ['open', 'escalated', 'closed'],
      default: 'open',
    },
    lastMessageAt: { type: Date, default: Date.now },
    messageCount: { type: Number, default: 0 },
  },
  { timestamps: true },
);

// Every read is "this user's conversations, newest first", so the index leads
// with userId and carries the sort. It also means an unscoped query cannot
// accidentally ride an index built for a different access pattern.
conversationSchema.index({ userId: 1, lastMessageAt: -1 });

export type ConversationAttrs = InferSchemaType<typeof conversationSchema> & {
  createdAt: Date;
  updatedAt: Date;
};

export type ConversationDocument = HydratedDocument<ConversationAttrs>;

export const Conversation: Model<ConversationAttrs> =
  (mongoose.models.Conversation as Model<ConversationAttrs>) ??
  mongoose.model<ConversationAttrs>('Conversation', conversationSchema);
