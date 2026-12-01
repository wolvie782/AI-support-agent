import { z } from 'zod';

export const emailSchema = z
  .email('enter a valid email address')
  .max(254)
  .transform((v) => v.trim().toLowerCase());

/**
 * Length is the dominant factor in password strength, so the floor is 10
 * rather than the usual 8, with a cheap composition check on top. The 72-byte
 * ceiling is a bcrypt limit: anything beyond it is silently truncated, which
 * would make longer passwords no stronger than their first 72 bytes.
 */
export const passwordSchema = z
  .string()
  .min(10, 'use at least 10 characters')
  .max(72, 'use at most 72 characters')
  .refine((v) => /[a-zA-Z]/.test(v), 'include at least one letter')
  .refine((v) => /\d/.test(v), 'include at least one number');

export const nameSchema = z
  .string()
  .trim()
  .min(1, 'name is required')
  .max(80, 'name is too long');

export const signupRequestSchema = z.strictObject({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
});

export const loginRequestSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1, 'password is required').max(72),
});

export const userRoleSchema = z.enum(['user', 'admin']);
export type UserRole = z.infer<typeof userRoleSchema>;

export const publicUserSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: userRoleSchema,
  createdAt: z.iso.datetime(),
});

/**
 * The refresh token is deliberately absent: it travels only as an httpOnly
 * cookie and is never exposed to JavaScript.
 */
export const authResponseSchema = z.object({
  accessToken: z.string(),
  expiresIn: z.number().int().positive(),
  user: publicUserSchema,
});

export type SignupRequest = z.infer<typeof signupRequestSchema>;
export type LoginRequest = z.infer<typeof loginRequestSchema>;
export type PublicUser = z.infer<typeof publicUserSchema>;
export type AuthResponse = z.infer<typeof authResponseSchema>;
