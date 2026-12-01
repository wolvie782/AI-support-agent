import mongoose, {
  Schema,
  type HydratedDocument,
  type InferSchemaType,
  type Model,
} from 'mongoose';

/**
 * Only the SHA-256 of the token is persisted. A dump of this collection is
 * then useless for impersonation, the same reasoning that applies to
 * passwords. The raw value exists only in the user's cookie.
 *
 * `family` ties every rotation of a single login together. Presenting a token
 * that has already been rotated means the value leaked, so the whole family is
 * revoked rather than just that one token.
 */
const refreshTokenSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    family: { type: String, required: true, index: true },

    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    replacedByHash: { type: String, default: null },

    userAgent: { type: String, maxlength: 256 },
    ip: { type: String, maxlength: 64 },
  },
  { timestamps: true },
);

// Mongo reaps expired documents on its own, so revoked and stale tokens do not
// accumulate and no cleanup job is needed.
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type RefreshTokenAttrs = InferSchemaType<typeof refreshTokenSchema> & {
  createdAt: Date;
  updatedAt: Date;
};

export type RefreshTokenDocument = HydratedDocument<RefreshTokenAttrs>;

export const RefreshToken: Model<RefreshTokenAttrs> =
  (mongoose.models.RefreshToken as Model<RefreshTokenAttrs>) ??
  mongoose.model<RefreshTokenAttrs>('RefreshToken', refreshTokenSchema);
