import { createHash, randomBytes, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Types } from 'mongoose';
import type { UserRole } from '@support/shared';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { RefreshToken } from '../../db/models/RefreshToken';
import { AppError } from '../../utils/AppError';

export interface AccessTokenClaims {
  sub: string;
  role: UserRole;
  jti: string;
}

const ISSUER = 'ai-support-agent';

export function signAccessToken(userId: string, role: UserRole): string {
  return jwt.sign({ sub: userId, role, jti: randomUUID() }, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
    issuer: ISSUER,
  });
}

export function verifyAccessToken(token: string): AccessTokenClaims {
  try {
    // The algorithm is pinned. Without it a token signed with `alg: none`, or
    // with the public key of an asymmetric pair, would verify.
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      issuer: ISSUER,
    });

    if (typeof decoded === 'string' || !decoded.sub) throw new Error('malformed claims');
    return { sub: String(decoded.sub), role: decoded.role as UserRole, jti: String(decoded.jti) };
  } catch {
    throw AppError.unauthenticated('Your session has expired. Sign in again.');
  }
}

/** Hashing is unkeyed and fast on purpose: the input is 256 bits of entropy, not a password. */
export function hashRefreshToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

export interface IssuedRefreshToken {
  raw: string;
  expiresAt: Date;
}

interface IssueOptions {
  userId: Types.ObjectId;
  family?: string;
  userAgent?: string | undefined;
  ip?: string | undefined;
}

export async function issueRefreshToken({
  userId,
  family = randomUUID(),
  userAgent,
  ip,
}: IssueOptions): Promise<IssuedRefreshToken> {
  const raw = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);

  await RefreshToken.create({
    userId,
    tokenHash: hashRefreshToken(raw),
    family,
    expiresAt,
    userAgent: userAgent?.slice(0, 256),
    ip: ip?.slice(0, 64),
  });

  return { raw, expiresAt };
}

export interface RotationResult {
  userId: Types.ObjectId;
  token: IssuedRefreshToken;
}

/**
 * Exchanges a refresh token for a fresh one and invalidates the old.
 *
 * A token that is presented after it was already rotated is treated as
 * evidence of theft: the legitimate client and the attacker both hold copies,
 * and there is no way to tell which one is calling. Every token in the family
 * is revoked so the session is cut off for both, forcing a real sign-in.
 */
export async function rotateRefreshToken(
  raw: string,
  context: { userAgent?: string | undefined; ip?: string | undefined },
): Promise<RotationResult> {
  const tokenHash = hashRefreshToken(raw);
  const existing = await RefreshToken.findOne({ tokenHash });

  if (!existing) throw AppError.unauthenticated('Your session has expired. Sign in again.');

  if (existing.revokedAt) {
    logger.warn(
      { userId: String(existing.userId), family: existing.family },
      'refresh token reuse detected, revoking family',
    );
    await RefreshToken.updateMany(
      { family: existing.family, revokedAt: null },
      { $set: { revokedAt: new Date() } },
    );
    throw AppError.unauthenticated('Your session was ended for security reasons. Sign in again.');
  }

  if (existing.expiresAt.getTime() <= Date.now()) {
    throw AppError.unauthenticated('Your session has expired. Sign in again.');
  }

  const next = await issueRefreshToken({
    userId: existing.userId,
    family: existing.family,
    ...context,
  });

  existing.revokedAt = new Date();
  existing.replacedByHash = hashRefreshToken(next.raw);
  await existing.save();

  return { userId: existing.userId, token: next };
}

/** Revokes the presented token's whole family, which is what sign-out should mean. */
export async function revokeRefreshToken(raw: string): Promise<void> {
  const existing = await RefreshToken.findOne({ tokenHash: hashRefreshToken(raw) });
  if (!existing) return;

  await RefreshToken.updateMany(
    { family: existing.family, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
}

export async function revokeAllForUser(userId: Types.ObjectId): Promise<void> {
  await RefreshToken.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
}
