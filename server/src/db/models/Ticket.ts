import mongoose, {
  Schema,
  type HydratedDocument,
  type InferSchemaType,
  type Model,
} from 'mongoose';

const ticketSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true },
    subject: { type: String, required: true, maxlength: 200 },
    summary: { type: String, required: true, maxlength: 2000 },
    reason: {
      type: String,
      enum: ['requested', 'frustration', 'unanswered'],
      required: true,
    },
    priority: { type: String, enum: ['normal', 'high'], default: 'normal' },
    status: { type: String, enum: ['open', 'closed'], default: 'open' },
  },
  { timestamps: true },
);

ticketSchema.index({ userId: 1, createdAt: -1 });
// One open ticket per conversation, so a user repeating themselves does not
// create a queue of duplicates for whoever picks it up.
ticketSchema.index(
  { conversationId: 1 },
  { unique: true, partialFilterExpression: { status: 'open' } },
);

export type TicketAttrs = InferSchemaType<typeof ticketSchema> & {
  createdAt: Date;
  updatedAt: Date;
};

export type TicketDocument = HydratedDocument<TicketAttrs>;

export const Ticket: Model<TicketAttrs> =
  (mongoose.models.Ticket as Model<TicketAttrs>) ??
  mongoose.model<TicketAttrs>('Ticket', ticketSchema);
