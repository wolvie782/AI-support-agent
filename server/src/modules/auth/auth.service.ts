import bcrypt from 'bcrypt';
import type { PublicUser, UserRole } from '@support/shared';
import { env } from '../../config/env';
import { User, type UserDocument } from '../../db/models/User';
import { AppError } from '../../utils/AppError';

/**
 * Compared against when no account exists, so a login attempt costs the same
 * whether or not the email is registered. Without it the response time alone
 * tells an attacker which addresses have accounts.
 */
const DUMMY_HASH = bcrypt.hashSync('timing-equalisation-placeholder', 10);

export function toPublicUser(user: UserDocument): PublicUser {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role as UserRole,
    createdAt: (user.createdAt as Date).toISOString(),
  };
}

export async function createUser(input: {
  name: string;
  email: string;
  password: string;
}): Promise<UserDocument> {
  const passwordHash = await bcrypt.hash(input.password, env.BCRYPT_ROUNDS);

  // The unique index is what actually prevents duplicates. Checking first and
  // then inserting leaves a race between the two, and the duplicate key error
  // is already mapped to a 409 by the error handler.
  return User.create({ name: input.name, email: input.email, passwordHash });
}

export async function authenticate(email: string, password: string): Promise<UserDocument> {
  const user = await User.findOne({ email }).select('+passwordHash');

  if (user?.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
    throw new AppError(
      429,
      'ACCOUNT_LOCKED',
      `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
    );
  }

  const matches = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);

  if (!user || !matches) {
    if (user) await registerFailedAttempt(user);
    throw AppError.invalidCredentials();
  }

  if (user.failedLoginAttempts > 0 || user.lockedUntil) {
    await User.updateOne(
      { _id: user._id },
      { $set: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() } },
    );
  } else {
    await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
  }

  return user;
}

async function registerFailedAttempt(user: UserDocument): Promise<void> {
  const attempts = user.failedLoginAttempts + 1;
  const update: Record<string, unknown> = { failedLoginAttempts: attempts };

  if (attempts >= env.MAX_FAILED_LOGINS) {
    update.lockedUntil = new Date(Date.now() + env.ACCOUNT_LOCK_MINUTES * 60_000);
    update.failedLoginAttempts = 0;
  }

  await User.updateOne({ _id: user._id }, { $set: update });
}
