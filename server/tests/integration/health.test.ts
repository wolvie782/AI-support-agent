import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';

const app = createApp();

describe('health and error handling', () => {
  it('reports ok when the database is connected', async () => {
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'up' });
  });

  it('attaches a correlation id to every response', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('ignores a malformed inbound request id rather than echoing it back', async () => {
    const res = await request(app).get('/api/health').set('x-request-id', 'bad id with spaces');

    expect(res.headers['x-request-id']).not.toBe('bad id with spaces');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('preserves a well-formed inbound request id so traces survive a proxy hop', async () => {
    const res = await request(app).get('/api/health').set('x-request-id', 'trace-abc_123');
    expect(res.headers['x-request-id']).toBe('trace-abc_123');
  });

  it('returns a structured error for an unknown route', async () => {
    const res = await request(app).get('/api/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND' });
    expect(res.body.error.requestId).toBeTruthy();
  });

  it('rejects malformed json without leaking a parser stack', async () => {
    const res = await request(app)
      .post('/api/health')
      .set('content-type', 'application/json')
      .send('{broken');

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(res.body)).not.toMatch(/node_modules/);
  });

  it('rejects a body over the size ceiling', async () => {
    const res = await request(app)
      .post('/api/health')
      .set('content-type', 'application/json')
      .send(JSON.stringify({ blob: 'a'.repeat(64 * 1024) }));

    expect(res.status).toBe(413);
  });
});

describe('cross origin policy', () => {
  it('accepts a request from an allowed origin', async () => {
    const res = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');
    expect(res.status).toBe(200);
  });

  it('accepts a request with no origin, which is how curl and probes call', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
  });

  it('refuses a foreign origin with a clear 403 rather than a 500', async () => {
    const res = await request(app).get('/api/health').set('Origin', 'https://evil.example');

    // A plain Error from the cors callback surfaces as "Something went wrong
    // on our end", which blames the server for a configuration decision and
    // sends whoever is debugging it to entirely the wrong place.
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(res.body.error.message).toMatch(/not allowed/i);
  });
});

describe('static assets are not subject to the api cors allowlist', () => {
  it('does not reject a same-origin asset request that carries an Origin header', async () => {
    // Vite marks its module script and stylesheet `crossorigin`, so a browser
    // sends Origin even for assets from the origin that served the page. A
    // global allowlist 403s the app's own JavaScript, the HTML loads, and
    // nothing boots.
    const res = await request(app)
      .get('/assets/index-abc123.js')
      .set('Origin', 'https://some-deployed-host.example');

    expect(res.status).not.toBe(403);
  });

  it('still refuses a foreign origin on the api itself', async () => {
    const res = await request(app)
      .get('/api/health')
      .set('Origin', 'https://some-deployed-host.example');

    expect(res.status).toBe(403);
  });
});

describe('same-origin requests need no cors configuration', () => {
  it('accepts a request whose Origin is the host that served it', async () => {
    // How a single-service deployment looks: one process serves the page and
    // the API, so the browser's Origin is the deployment's own URL, which no
    // allowlist was ever told about. Without this a fresh deploy rejects its
    // own sign-in form.
    const res = await request(app)
      .get('/api/health')
      .set('Host', 'my-app.onrender.com')
      .set('X-Forwarded-Proto', 'https')
      .set('Origin', 'https://my-app.onrender.com');

    expect(res.status).toBe(200);
  });

  it('still refuses an origin that merely resembles the host', async () => {
    const res = await request(app)
      .get('/api/health')
      .set('Host', 'my-app.onrender.com')
      .set('X-Forwarded-Proto', 'https')
      .set('Origin', 'https://my-app.onrender.com.evil.example');

    expect(res.status).toBe(403);
  });
});
