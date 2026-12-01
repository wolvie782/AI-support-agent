import { Router } from 'express';
import { loginRequestSchema, signupRequestSchema } from '@support/shared';
import { validate } from '../../middleware/validate';
import { requireAuth } from '../../middleware/requireAuth';
import { authLimiter } from '../../middleware/rateLimit';
import { login, logout, me, refresh, signup } from './auth.controller';

export const authRouter = Router();

authRouter.post('/signup', authLimiter, validate(signupRequestSchema), signup);
authRouter.post('/login', authLimiter, validate(loginRequestSchema), login);
authRouter.post('/refresh', refresh);
authRouter.post('/logout', logout);
authRouter.get('/me', requireAuth, me);
