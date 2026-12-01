import { describe, expect, it } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { User } from '../../src/db/models/User';
import { cookieAttributes, parseCookies, refreshWith, signUp, validUser } from '../helpers/client';

const app = createApp();

describe('signup', () => {
  it('creates an account and opens a session', async () => {
    const res = await request(app).post('/api/auth/signup').send(validUser);

    expect(res.status).toBe(201);
    expect(res.body.accessToken).toBeTypeOf('string');
    expect(res.body.user).toMatchObject({ email: validUser.email, role: 'user' });
  });

  it('never returns the password hash', async () => {
    const res = await request(app).post('/api/auth/signup').send(validUser);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|\$2[aby]\$/);
  });

  it('keeps the refresh token out of the response body', async () => {
    const res = await request(app).post('/api/auth/signup').send(validUser);
    const cookies = parseCookies(res);

    expect(cookies.refresh_token).toBeTruthy();
    expect(JSON.stringify(res.body)).not.toContain(cookies.refresh_token);
  });

  it('marks the refresh cookie httpOnly, sameSite and path scoped', async () => {
    const res = await request(app).post('/api/auth/signup').send(validUser);
    const attrs = cookieAttributes(res, 'refresh_token');

    expect(attrs).toMatch(/HttpOnly/i);
    expect(attrs).toMatch(/SameSite=Strict/i);
    expect(attrs).toMatch(/Path=\/api\/auth/i);
  });

  it('leaves the csrf cookie readable by script, since the page must echo it', async () => {
    const res = await request(app).post('/api/auth/signup').send(validUser);
    expect(cookieAttributes(res, 'csrf_token')).not.toMatch(/HttpOnly/i);
  });

  it('rejects a password below the length floor', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ ...validUser, password: 'short1' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.details?.[0]?.path).toBe('password');
  });

  it('stores the email lowercased so casing cannot create a second account', async () => {
    await request(app)
      .post('/api/auth/signup')
      .send({ ...validUser, email: 'Ada@Example.COM' })
      .expect(201);

    const duplicate = await request(app).post('/api/auth/signup').send(validUser);
    expect(duplicate.status).toBe(409);
  });

  it('rejects a duplicate email', async () => {
    await request(app).post('/api/auth/signup').send(validUser).expect(201);
    const res = await request(app).post('/api/auth/signup').send(validUser);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('refuses unexpected fields rather than persisting them', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ ...validUser, role: 'admin' });

    expect(res.status).toBe(400);
    await expect(User.countDocuments({ role: 'admin' })).resolves.toBe(0);
  });

  it('is not fooled by an operator in place of a string', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ ...validUser, email: { $ne: null } });

    expect(res.status).toBe(400);
  });
});

describe('login', () => {
  it('signs in with correct credentials', async () => {
    await request(app).post('/api/auth/signup').send(validUser).expect(201);

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: validUser.email, password: validUser.password });

    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTypeOf('string');
  });

  it('gives the same answer for a wrong password and an unknown account', async () => {
    await request(app).post('/api/auth/signup').send(validUser).expect(201);

    const wrongPassword = await request(app)
      .post('/api/auth/login')
      .send({ email: validUser.email, password: 'wrong-password-1' });

    const unknownEmail = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: validUser.password });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(unknownEmail.body.error.code).toBe(wrongPassword.body.error.code);
    expect(unknownEmail.body.error.message).toBe(wrongPassword.body.error.message);
  });

  it('locks the account after repeated failures', async () => {
    await request(app).post('/api/auth/signup').send(validUser).expect(201);

    for (let i = 0; i < 5; i += 1) {
      await request(app)
        .post('/api/auth/login')
        .send({ email: validUser.email, password: 'wrong-password-1' });
    }

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: validUser.email, password: validUser.password });

    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('clears the failure counter after a successful sign in', async () => {
    await request(app).post('/api/auth/signup').send(validUser).expect(201);

    await request(app)
      .post('/api/auth/login')
      .send({ email: validUser.email, password: 'wrong-password-1' });

    await request(app)
      .post('/api/auth/login')
      .send({ email: validUser.email, password: validUser.password })
      .expect(200);

    const user = await User.findOne({ email: validUser.email });
    expect(user?.failedLoginAttempts).toBe(0);
  });
});

describe('access tokens', () => {
  it('rejects a request with no token', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
  });

  it('returns the signed in user', async () => {
    const session = await signUp(app);

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${session.accessToken}`);

    expect(res.status).toBe(200);
    expect(res.body.email).toBe(validUser.email);
  });

  it('rejects a tampered signature', async () => {
    const session = await signUp(app);
    const tampered = `${session.accessToken.slice(0, -4)}aaaa`;

    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${tampered}`);
    expect(res.status).toBe(401);
  });

  it('rejects an unsigned token claiming alg none', async () => {
    const forged = jwt.sign({ sub: '507f1f77bcf86cd799439011', role: 'admin' }, '', {
      algorithm: 'none',
    });

    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${forged}`);
    expect(res.status).toBe(401);
  });

  it('rejects a token signed with a different secret', async () => {
    const forged = jwt.sign({ sub: '507f1f77bcf86cd799439011', role: 'admin' }, 'a'.repeat(40), {
      algorithm: 'HS256',
      issuer: 'ai-support-agent',
    });

    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${forged}`);
    expect(res.status).toBe(401);
  });
});

describe('refresh rotation', () => {
  it('issues a new token pair and invalidates the presented one', async () => {
    const session = await signUp(app);

    const first = await refreshWith(app, session).expect(200);
    const rotated = parseCookies(first).refresh_token;

    expect(rotated).toBeTruthy();
    expect(rotated).not.toBe(session.refreshToken);
    expect(first.body.accessToken).toBeTypeOf('string');
  });

  it('refuses a token that has already been rotated', async () => {
    const session = await signUp(app);
    await refreshWith(app, session).expect(200);

    const replay = await refreshWith(app, session);
    expect(replay.status).toBe(401);
  });

  it('revokes the whole family when a rotated token is replayed', async () => {
    const session = await signUp(app);

    const first = await refreshWith(app, session).expect(200);
    const freshCookies = parseCookies(first);

    // The attacker replays the stolen, already-rotated token.
    await refreshWith(app, session).expect(401);

    // The legitimate client's current token must now be dead too, because the
    // server cannot tell which party is which once a value has leaked.
    const legitimate = await refreshWith(app, {
      refreshToken: freshCookies.refresh_token!,
      csrfToken: freshCookies.csrf_token!,
    });

    expect(legitimate.status).toBe(401);
  });

  it('refuses a refresh without the csrf header', async () => {
    const session = await signUp(app);

    const res = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', [
        `refresh_token=${session.refreshToken}`,
        `csrf_token=${session.csrfToken}`,
      ]);

    expect(res.status).toBe(403);
  });

  it('refuses a refresh where the csrf header does not match the cookie', async () => {
    const session = await signUp(app);

    const res = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', [
        `refresh_token=${session.refreshToken}`,
        `csrf_token=${session.csrfToken}`,
      ])
      .set('x-csrf-token', 'not-the-right-value');

    expect(res.status).toBe(403);
  });

  it('refuses a refresh with no session cookie', async () => {
    const res = await request(app).post('/api/auth/refresh');
    expect(res.status).toBeGreaterThanOrEqual(401);
  });
});

describe('logout', () => {
  it('revokes the session server side', async () => {
    const session = await signUp(app);

    await request(app)
      .post('/api/auth/logout')
      .set('Cookie', [`refresh_token=${session.refreshToken}`])
      .expect(204);

    const res = await refreshWith(app, session);
    expect(res.status).toBe(401);
  });

  it('succeeds even when there is no active session to clear', async () => {
    await request(app).post('/api/auth/logout').expect(204);
  });
});

describe('refresh on a cold load', () => {
  it('answers 401 when the visitor has no cookies at all', async () => {
    // A first-time visitor hits this on mount. Reporting a CSRF failure here
    // would be both inaccurate and unactionable, since there is no session.
    const res = await request(app).post('/api/auth/refresh');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('still reports a csrf failure when a session cookie is present', async () => {
    const session = await signUp(app);

    const res = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', [`refresh_token=${session.refreshToken}`, `csrf_token=${session.csrfToken}`]);

    expect(res.status).toBe(403);
  });
});

describe('cookie scoping', () => {
  it('scopes the csrf cookie to the whole site so the app can read it back', async () => {
    const res = await request(app).post('/api/auth/signup').send(validUser);
    const attrs = cookieAttributes(res, 'csrf_token');

    // document.cookie only exposes cookies matching the current page path.
    // Scoped to /api/auth this is invisible to every page in the app, the
    // client cannot echo it, and session restore on reload fails as a CSRF
    // error that silently signs the user out.
    expect(attrs).toMatch(/Path=\/(;|$)/i);
    expect(attrs).not.toMatch(/Path=\/api\/auth/i);
  });

  it('keeps the refresh cookie narrowly scoped and unreadable', async () => {
    const res = await request(app).post('/api/auth/signup').send(validUser);
    const attrs = cookieAttributes(res, 'refresh_token');

    expect(attrs).toMatch(/Path=\/api\/auth/i);
    expect(attrs).toMatch(/HttpOnly/i);
  });
});
