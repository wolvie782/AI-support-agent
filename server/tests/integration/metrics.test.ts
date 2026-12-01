import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';
import { User } from '../../src/db/models/User';
import { Message } from '../../src/db/models/Message';
import { invalidateCorpusCache } from '../../src/modules/knowledge/retrieval.service';
import { seedKnowledgeBase } from '../../src/modules/knowledge/seed';
import { signUp } from '../helpers/client';
import { signAccessToken } from '../../src/modules/auth/token.service';

const app = createApp();

beforeEach(async () => {
  invalidateCorpusCache();
  await seedKnowledgeBase();
});

async function adminToken(userId: string) {
  await User.updateOne({ _id: userId }, { $set: { role: 'admin' } });
  return signAccessToken(userId, 'admin');
}

describe('metrics access control', () => {
  it('refuses an anonymous caller', async () => {
    const res = await request(app).get('/api/metrics');
    expect(res.status).toBe(401);
  });

  it('refuses an ordinary signed in user', async () => {
    const user = await signUp(app);

    const res = await request(app)
      .get('/api/metrics')
      .set('Authorization', `Bearer ${user.accessToken}`);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('cannot be reached by claiming the admin role in an unsigned token', async () => {
    const user = await signUp(app);
    const [, payload] = user.accessToken.split('.');
    const tampered = `eyJhbGciOiJub25lIn0.${payload}.`;

    const res = await request(app).get('/api/metrics').set('Authorization', `Bearer ${tampered}`);
    expect(res.status).toBe(401);
  });

  it('allows an admin', async () => {
    const user = await signUp(app);
    const token = await adminToken(user.userId);

    const res = await request(app).get('/api/metrics').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
  });
});

describe('metrics content', () => {
  it('reports totals and usage after real traffic', async () => {
    const user = await signUp(app);

    await request(app)
      .post('/api/chat/send')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ message: 'How long do I have to ask for a refund?' });

    const token = await adminToken(user.userId);
    const res = await request(app).get('/api/metrics').set('Authorization', `Bearer ${token}`);

    expect(res.body.totals).toMatchObject({ users: 1, conversations: 1, messages: 2 });
    expect(res.body.usage.totalTokens).toBeGreaterThan(0);
    expect(res.body.usage.avgLatencyMs).toBeGreaterThanOrEqual(0);
    expect(res.body.quality.groundedRate).toBe(1);
  });

  it('surfaces which documents the assistant relies on', async () => {
    const user = await signUp(app);

    await request(app)
      .post('/api/chat/send')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ message: 'How long do I have to ask for a refund?' });

    const token = await adminToken(user.userId);
    const res = await request(app).get('/api/metrics').set('Authorization', `Bearer ${token}`);

    expect(res.body.topDocuments[0].source).toBe('refunds.md');
    expect(res.body.topDocuments[0].retrievals).toBeGreaterThan(0);
  });

  it('tracks the thumbs down rate', async () => {
    const user = await signUp(app);

    await request(app)
      .post('/api/chat/send')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ message: 'How do refunds work?' });

    const assistant = await Message.findOne({ userId: user.userId, role: 'assistant' });
    await request(app)
      .patch(`/api/messages/${assistant!._id}/feedback`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ feedback: 'down' });

    const token = await adminToken(user.userId);
    const res = await request(app).get('/api/metrics').set('Authorization', `Bearer ${token}`);

    expect(res.body.quality.thumbsDownRate).toBe(1);
  });

  it('returns zeroed metrics rather than failing on an empty system', async () => {
    const user = await signUp(app);
    const token = await adminToken(user.userId);

    const res = await request(app).get('/api/metrics').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.usage.totalCostUsd).toBe(0);
    expect(res.body.usage.p95LatencyMs).toBe(0);
    expect(res.body.messagesPerDay).toEqual([]);
  });

  it('rejects an out of range window', async () => {
    const user = await signUp(app);
    const token = await adminToken(user.userId);

    const res = await request(app)
      .get('/api/metrics?days=500')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(400);
  });
});
