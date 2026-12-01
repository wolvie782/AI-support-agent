import request from 'supertest';
import type { Express } from 'express';

export function parseCookies(res: request.Response): Record<string, string> {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];

  return Object.fromEntries(
    list.map((c) => {
      const [pair] = c.split(';');
      const idx = pair!.indexOf('=');
      return [pair!.slice(0, idx), decodeURIComponent(pair!.slice(idx + 1))];
    }),
  );
}

export function cookieAttributes(res: request.Response, name: string): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list.find((c) => c.startsWith(`${name}=`)) ?? '';
}

export const validUser = {
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  password: 'correct-horse-9',
};

export interface Session {
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  userId: string;
}

export async function signUp(
  app: Express,
  overrides: Partial<typeof validUser> = {},
): Promise<Session> {
  const res = await request(app)
    .post('/api/auth/signup')
    .send({ ...validUser, ...overrides })
    .expect(201);

  const cookies = parseCookies(res);
  return {
    accessToken: res.body.accessToken,
    refreshToken: cookies.refresh_token!,
    csrfToken: cookies.csrf_token!,
    userId: res.body.user.id,
  };
}

/** Sends a refresh with the cookie pair and matching header a browser would. */
export function refreshWith(app: Express, session: Pick<Session, 'refreshToken' | 'csrfToken'>) {
  return request(app)
    .post('/api/auth/refresh')
    .set('Cookie', [`refresh_token=${session.refreshToken}`, `csrf_token=${session.csrfToken}`])
    .set('x-csrf-token', session.csrfToken);
}
