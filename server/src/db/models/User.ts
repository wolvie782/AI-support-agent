import mongoose, {
  Schema,
  type HydratedDocument,
  type InferSchemaType,
  type Model,
} from 'mongoose';

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    // Excluded by default so a stray `User.find()` cannot leak hashes into a
    // response or a log line. Callers that need it opt in explicitly.
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['user', 'admin'], default: 'user', index: true },

    failedLoginAttempts: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform(_doc, ret: Record<string, unknown>) {
        ret.id = String(ret._id);
        delete ret._id;
        delete ret.__v;
        delete ret.passwordHash;
        delete ret.failedLoginAttempts;
        delete ret.lockedUntil;
        return ret;
      },
    },
  },
);

export type UserAttrs = InferSchemaType<typeof userSchema> & {
  createdAt: Date;
  updatedAt: Date;
};

export type UserDocument = HydratedDocument<UserAttrs>;

export const User: Model<UserAttrs> =
  (mongoose.models.User as Model<UserAttrs>) ?? mongoose.model<UserAttrs>('User', userSchema);
