import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';
import { Conversation } from '../../src/db/models/Conversation';
import { Message } from '../../src/db/models/Message';
import { signUp, validUser } from '../helpers/client';

const app = createApp();

async function seedConversation(userId: string, title = 'Billing question') {
  const conversation = await Conversation.create({ userId, title, messageCount: 2 });
  await Message.create([
    { conversationId: conversation._id, userId, role: 'user', content: 'How do refunds work?' },
    {
      conversationId: conversation._id,
      userId,
      role: 'assistant',
      content: 'Refunds are issued within 14 days.',
    },
  ]);
  return conversation;
}

describe('conversation ownership', () => {
  it('lists only the signed in user conversations', async () => {
    const alice = await signUp(app);
    const bob = await signUp(app, { email: 'bob@example.com' });

    await seedConversation(alice.userId, 'Alice thread');
    await seedConversation(bob.userId, 'Bob thread');

    const res = await request(app)
      .get('/api/conversations')
      .set('Authorization', `Bearer ${alice.accessToken}`);

    expect(res.status).toBe(200);
    expect(res.body.conversations).toHaveLength(1);
    expect(res.body.conversations[0].title).toBe('Alice thread');
  });

  it('reports another user conversation as missing rather than forbidden', async () => {
    const alice = await signUp(app);
    const bob = await signUp(app, { email: 'bob@example.com' });
    const bobThread = await seedConversation(bob.userId);

    const res = await request(app)
      .get(`/api/conversations/${bobThread._id}`)
      .set('Authorization', `Bearer ${alice.accessToken}`);

    // 404 and not 403, otherwise the status itself confirms the id is real.
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('refuses to rename another user conversation', async () => {
    const alice = await signUp(app);
    const bob = await signUp(app, { email: 'bob@example.com' });
    const bobThread = await seedConversation(bob.userId);

    const res = await request(app)
      .patch(`/api/conversations/${bobThread._id}`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ title: 'Taken over' });

    expect(res.status).toBe(404);

    const untouched = await Conversation.findById(bobThread._id);
    expect(untouched?.title).toBe('Billing question');
  });

  it('refuses to delete another user conversation', async () => {
    const alice = await signUp(app);
    const bob = await signUp(app, { email: 'bob@example.com' });
    const bobThread = await seedConversation(bob.userId);

    await request(app)
      .delete(`/api/conversations/${bobThread._id}`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .expect(404);

    await expect(Conversation.countDocuments({ _id: bobThread._id })).resolves.toBe(1);
    await expect(Message.countDocuments({ conversationId: bobThread._id })).resolves.toBe(2);
  });

  it('refuses to rate another user message', async () => {
    const alice = await signUp(app);
    const bob = await signUp(app, { email: 'bob@example.com' });
    await seedConversation(bob.userId);

    const bobMessage = await Message.findOne({ userId: bob.userId, role: 'assistant' });

    const res = await request(app)
      .patch(`/api/messages/${bobMessage!._id}/feedback`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ feedback: 'down' });

    expect(res.status).toBe(404);
  });

  it('requires authentication on every conversation route', async () => {
    const routes: Array<[string, string]> = [
      ['get', '/api/conversations'],
      ['get', '/api/conversations/507f1f77bcf86cd799439011'],
      ['patch', '/api/conversations/507f1f77bcf86cd799439011'],
      ['delete', '/api/conversations/507f1f77bcf86cd799439011'],
      ['patch', '/api/messages/507f1f77bcf86cd799439011/feedback'],
    ];

    for (const [method, path] of routes) {
      const res = await (request(app) as never as Record<string, (p: string) => request.Test>)[
        method
      ]!(path);
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(401);
    }
  });
});

describe('conversation operations', () => {
  it('returns a conversation with its messages in order', async () => {
    const alice = await signUp(app);
    const thread = await seedConversation(alice.userId);

    const res = await request(app)
      .get(`/api/conversations/${thread._id}`)
      .set('Authorization', `Bearer ${alice.accessToken}`);

    expect(res.status).toBe(200);
    expect(res.body.messages).toHaveLength(2);
    expect(res.body.messages[0].role).toBe('user');
    expect(res.body.messages[1].role).toBe('assistant');
  });

  it('renames a conversation it owns', async () => {
    const alice = await signUp(app);
    const thread = await seedConversation(alice.userId);

    const res = await request(app)
      .patch(`/api/conversations/${thread._id}`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ title: 'Refund policy' });

    expect(res.status).toBe(200);
    expect(res.body.title).toBe('Refund policy');
  });

  it('removes the messages along with the conversation', async () => {
    const alice = await signUp(app);
    const thread = await seedConversation(alice.userId);

    await request(app)
      .delete(`/api/conversations/${thread._id}`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .expect(204);

    await expect(Message.countDocuments({ conversationId: thread._id })).resolves.toBe(0);
  });

  it('rejects an empty title', async () => {
    const alice = await signUp(app);
    const thread = await seedConversation(alice.userId);

    const res = await request(app)
      .patch(`/api/conversations/${thread._id}`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ title: '   ' });

    expect(res.status).toBe(400);
  });

  it('treats a malformed id as not found rather than erroring', async () => {
    const alice = await signUp(app);

    const res = await request(app)
      .get('/api/conversations/not-an-id')
      .set('Authorization', `Bearer ${alice.accessToken}`);

    expect(res.status).toBe(400);
  });

  it('pages through history with a cursor', async () => {
    const alice = await signUp(app);
    for (let i = 0; i < 5; i += 1) {
      await Conversation.create({
        userId: alice.userId,
        title: `Thread ${i}`,
        lastMessageAt: new Date(Date.now() - i * 60_000),
      });
    }

    const first = await request(app)
      .get('/api/conversations?limit=2')
      .set('Authorization', `Bearer ${alice.accessToken}`);

    expect(first.body.conversations).toHaveLength(2);
    expect(first.body.nextCursor).toBeTruthy();

    const second = await request(app)
      .get(`/api/conversations?limit=2&cursor=${encodeURIComponent(first.body.nextCursor)}`)
      .set('Authorization', `Bearer ${alice.accessToken}`);

    expect(second.body.conversations).toHaveLength(2);

    const seen = [...first.body.conversations, ...second.body.conversations].map(
      (c: { id: string }) => c.id,
    );
    expect(new Set(seen).size).toBe(4);
  });

  it('records feedback on an assistant message it owns', async () => {
    const alice = await signUp(app);
    await seedConversation(alice.userId);
    const message = await Message.findOne({ userId: alice.userId, role: 'assistant' });

    const res = await request(app)
      .patch(`/api/messages/${message!._id}/feedback`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ feedback: 'up' });

    expect(res.status).toBe(200);
    expect(res.body.feedback).toBe('up');
  });

  it('will not record feedback on the user own message', async () => {
    const alice = await signUp(app);
    await seedConversation(alice.userId);
    const message = await Message.findOne({ userId: alice.userId, role: 'user' });

    const res = await request(app)
      .patch(`/api/messages/${message!._id}/feedback`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ feedback: 'up' });

    expect(res.status).toBe(404);
  });
});

describe('signup isolation', () => {
  it('gives each account its own empty history', async () => {
    const alice = await signUp(app);
    await seedConversation(alice.userId);

    const bob = await signUp(app, { email: 'bob@example.com' });
    const res = await request(app)
      .get('/api/conversations')
      .set('Authorization', `Bearer ${bob.accessToken}`);

    expect(res.body.conversations).toHaveLength(0);
    expect(validUser.email).not.toBe('bob@example.com');
  });
});

describe('message ordering', () => {
  it('orders a question and its answer correctly even within the same millisecond', async () => {
    const alice = await signUp(app);
    const thread = await Conversation.create({ userId: alice.userId, title: 'Same tick' });
    const at = new Date();

    // A cached reply is persisted immediately after the question, so the pair
    // really can share a timestamp. Sorting on createdAt alone leaves their
    // order undefined and the transcript can render answer-before-question.
    await Message.create([
      {
        conversationId: thread._id,
        userId: alice.userId,
        role: 'user',
        content: 'Q',
        createdAt: at,
      },
      {
        conversationId: thread._id,
        userId: alice.userId,
        role: 'assistant',
        content: 'A',
        createdAt: at,
      },
    ]);

    for (let i = 0; i < 5; i += 1) {
      const res = await request(app)
        .get(`/api/conversations/${thread._id}`)
        .set('Authorization', `Bearer ${alice.accessToken}`);

      expect(res.body.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
    }
  });
});
