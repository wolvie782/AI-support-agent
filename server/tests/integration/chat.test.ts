import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';
import { Conversation } from '../../src/db/models/Conversation';
import { Message } from '../../src/db/models/Message';
import { Ticket } from '../../src/db/models/Ticket';
import { ResponseCache } from '../../src/db/models/ResponseCache';
import { invalidateCorpusCache } from '../../src/modules/knowledge/retrieval.service';
import { seedKnowledgeBase } from '../../src/modules/knowledge/seed';
import { signUp } from '../helpers/client';

const app = createApp();

beforeEach(async () => {
  invalidateCorpusCache();
  await seedKnowledgeBase();
});

function send(token: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const req = request(app).post('/api/chat/send').set('Authorization', `Bearer ${token}`);
  if (idempotencyKey) req.set('Idempotency-Key', idempotencyKey);
  return req.send(body);
}

describe('sending a message', () => {
  it('answers from the knowledge base and starts a conversation', async () => {
    const user = await signUp(app);

    const res = await send(user.accessToken, {
      message: 'How long do I have to ask for a refund?',
    });

    expect(res.status).toBe(200);
    expect(res.body.assistantMessage.content).toContain('14 days');
    expect(res.body.assistantMessage.citations.length).toBeGreaterThan(0);
    expect(res.body.conversation.id).toBeTruthy();
  });

  it('titles the conversation from the opening question', async () => {
    const user = await signUp(app);
    const res = await send(user.accessToken, { message: 'How do I enable two factor auth?' });

    expect(res.body.conversation.title).toContain('two factor');
  });

  it('continues an existing conversation instead of starting a new one', async () => {
    const user = await signUp(app);
    const first = await send(user.accessToken, { message: 'What plans do you offer?' });

    const second = await send(user.accessToken, {
      message: 'And what does the team plan cost?',
      conversationId: first.body.conversation.id,
    });

    expect(second.body.conversation.id).toBe(first.body.conversation.id);
    await expect(Conversation.countDocuments({ userId: user.userId })).resolves.toBe(1);
  });

  it('refuses to answer a question the documentation does not cover', async () => {
    const user = await signUp(app);
    const res = await send(user.accessToken, { message: 'What is the capital of Peru?' });

    expect(res.status).toBe(200);
    expect(res.body.assistantMessage.citations).toHaveLength(0);
    expect(res.body.assistantMessage.content).toMatch(/human|support team|documentation/i);
  });

  it('will not write into a conversation owned by someone else', async () => {
    const alice = await signUp(app);
    const bob = await signUp(app, { email: 'bob@example.com' });
    const bobThread = await Conversation.create({ userId: bob.userId, title: 'Bob thread' });

    const res = await send(alice.accessToken, {
      message: 'hello',
      conversationId: String(bobThread._id),
    });

    expect(res.status).toBe(404);
    await expect(Message.countDocuments({ conversationId: bobThread._id })).resolves.toBe(0);
  });

  it('rejects an empty message', async () => {
    const user = await signUp(app);
    const res = await send(user.accessToken, { message: '   ' });
    expect(res.status).toBe(400);
  });

  it('rejects a message beyond the length ceiling', async () => {
    const user = await signUp(app);
    const res = await send(user.accessToken, { message: 'a'.repeat(5000) });
    expect(res.status).toBe(400);
  });

  it('requires authentication', async () => {
    const res = await request(app).post('/api/chat/send').send({ message: 'hello' });
    expect(res.status).toBe(401);
  });

  it('records usage against the message for cost tracking', async () => {
    const user = await signUp(app);
    await send(user.accessToken, { message: 'How do refunds work?' });

    const assistant = await Message.findOne({ userId: user.userId, role: 'assistant' });
    expect(assistant?.model).toBeTruthy();
    expect(assistant?.latencyMs).toBeTypeOf('number');
    expect(assistant?.tokensIn).toBeGreaterThan(0);
  });
});

describe('idempotency', () => {
  it('does not duplicate a message when the same key is retried', async () => {
    const user = await signUp(app);
    const key = 'retry-key-12345678';

    const first = await send(user.accessToken, { message: 'How do refunds work?' }, key);
    const second = await send(user.accessToken, { message: 'How do refunds work?' }, key);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body.userMessage.id).toBe(first.body.userMessage.id);
    expect(second.body.assistantMessage.id).toBe(first.body.assistantMessage.id);

    await expect(Message.countDocuments({ userId: user.userId, role: 'user' })).resolves.toBe(1);
  });

  it('treats a different key as a new message', async () => {
    const user = await signUp(app);

    await send(user.accessToken, { message: 'How do refunds work?' }, 'key-aaaaaaaa');
    await send(user.accessToken, { message: 'How do refunds work?' }, 'key-bbbbbbbb');

    await expect(Message.countDocuments({ userId: user.userId, role: 'user' })).resolves.toBe(2);
  });

  it('scopes keys per user so two people cannot collide', async () => {
    const alice = await signUp(app);
    const bob = await signUp(app, { email: 'bob@example.com' });
    const key = 'shared-key-12345678';

    await send(alice.accessToken, { message: 'How do refunds work?' }, key);
    const bobRes = await send(bob.accessToken, { message: 'How do refunds work?' }, key);

    expect(bobRes.status).toBe(200);
    await expect(Message.countDocuments({ userId: bob.userId, role: 'user' })).resolves.toBe(1);
  });
});

describe('response cache', () => {
  it('serves a repeated question without calling the model again', async () => {
    const user = await signUp(app);

    await send(user.accessToken, { message: 'How long do I have to ask for a refund?' });
    await send(user.accessToken, { message: 'how long do i have to ask for a refund' });

    const cached = await Message.findOne({
      userId: user.userId,
      role: 'assistant',
      servedFromCache: true,
    });

    expect(cached).toBeTruthy();
    await expect(ResponseCache.countDocuments()).resolves.toBe(1);
  });

  it('does not cache an answer it could not ground', async () => {
    const user = await signUp(app);
    await send(user.accessToken, { message: 'What is the capital of Peru?' });

    await expect(ResponseCache.countDocuments()).resolves.toBe(0);
  });
});

describe('daily quota', () => {
  it('reports remaining messages', async () => {
    const user = await signUp(app);

    const res = await request(app)
      .get('/api/chat/quota')
      .set('Authorization', `Bearer ${user.accessToken}`);

    expect(res.status).toBe(200);
    expect(res.body.remaining).toBe(res.body.limit);
  });

  it('counts a sent message against the quota', async () => {
    const user = await signUp(app);
    await send(user.accessToken, { message: 'How do refunds work?' });

    const res = await request(app)
      .get('/api/chat/quota')
      .set('Authorization', `Bearer ${user.accessToken}`);

    expect(res.body.used).toBe(1);
  });

  it('counts each user separately', async () => {
    const alice = await signUp(app);
    const bob = await signUp(app, { email: 'bob@example.com' });

    await send(alice.accessToken, { message: 'How do refunds work?' });

    const res = await request(app)
      .get('/api/chat/quota')
      .set('Authorization', `Bearer ${bob.accessToken}`);

    expect(res.body.used).toBe(0);
  });
});

describe('escalation', () => {
  it('opens a ticket when the user asks for a human', async () => {
    const user = await signUp(app);
    const res = await send(user.accessToken, { message: 'this is not helping, I want a human' });

    const ticket = await Ticket.findOne({ userId: user.userId });
    expect(ticket).toBeTruthy();
    expect(ticket?.status).toBe('open');
    expect(res.body.assistantMessage.content).toMatch(/passed this to a human/i);
  });

  it('marks the conversation as escalated', async () => {
    const user = await signUp(app);
    const res = await send(user.accessToken, { message: 'let me speak to a person please' });

    const conversation = await Conversation.findById(res.body.conversation.id);
    expect(conversation?.status).toBe('escalated');
  });

  it('raises priority when the user is clearly frustrated', async () => {
    const user = await signUp(app);
    await send(user.accessToken, { message: 'this is ridiculous and a waste of my time' });

    const ticket = await Ticket.findOne({ userId: user.userId });
    expect(ticket?.priority).toBe('high');
  });

  it('does not open a second ticket for the same conversation', async () => {
    const user = await signUp(app);
    const first = await send(user.accessToken, { message: 'I want to talk to a human' });

    await send(user.accessToken, {
      message: 'seriously, get me a real person',
      conversationId: first.body.conversation.id,
    });

    await expect(Ticket.countDocuments({ userId: user.userId })).resolves.toBe(1);
  });

  it('leaves an ordinary question alone', async () => {
    const user = await signUp(app);
    await send(user.accessToken, { message: 'How do refunds work?' });

    await expect(Ticket.countDocuments()).resolves.toBe(0);
  });
});

describe('streaming', () => {
  it('streams a grounded answer and ends with the saved message', async () => {
    const user = await signUp(app);

    const res = await request(app)
      .post('/api/chat/stream')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ message: 'How long do I have to ask for a refund?' });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);

    const body = res.text;
    expect(body).toContain('event: meta');
    expect(body).toContain('event: delta');
    expect(body).toContain('event: done');

    const assistant = await Message.findOne({ userId: user.userId, role: 'assistant' });
    expect(assistant?.content).toContain('14 days');
    expect(assistant?.partial).toBe(false);
  });

  it('sends citations on the meta event before any text', async () => {
    const user = await signUp(app);

    const res = await request(app)
      .post('/api/chat/stream')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ message: 'How long do I have to ask for a refund?' });

    const metaIndex = res.text.indexOf('event: meta');
    const deltaIndex = res.text.indexOf('event: delta');

    expect(metaIndex).toBeGreaterThanOrEqual(0);
    expect(metaIndex).toBeLessThan(deltaIndex);
    expect(res.text).toContain('refunds.md');
  });

  it('reports a quota or ownership failure as a normal error, not a stream', async () => {
    const alice = await signUp(app);
    const bob = await signUp(app, { email: 'bob@example.com' });
    const bobThread = await Conversation.create({ userId: bob.userId, title: 'Bob thread' });

    const res = await request(app)
      .post('/api/chat/stream')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ message: 'hello', conversationId: String(bobThread._id) });

    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/application\/json/);
  });

  it('requires authentication', async () => {
    const res = await request(app).post('/api/chat/stream').send({ message: 'hello' });
    expect(res.status).toBe(401);
  });
});

describe('chat history', () => {
  it('returns the caller chat log newest first across every thread', async () => {
    const user = await signUp(app);

    await send(user.accessToken, { message: 'How do refunds work?' });
    await send(user.accessToken, { message: 'How do I export my data?' });

    const res = await request(app)
      .get('/api/chat/history')
      .set('Authorization', `Bearer ${user.accessToken}`);

    expect(res.status).toBe(200);
    // Two exchanges, so four messages.
    expect(res.body.messages).toHaveLength(4);
    expect(res.body.messages[0].content).not.toContain('How do refunds work?');
    expect(res.body.messages.at(-1).content).toBe('How do refunds work?');
  });

  it('labels each entry with the thread it came from', async () => {
    const user = await signUp(app);
    await send(user.accessToken, { message: 'How do refunds work?' });

    const res = await request(app)
      .get('/api/chat/history')
      .set('Authorization', `Bearer ${user.accessToken}`);

    expect(res.body.messages[0].conversationTitle).toContain('refunds');
  });

  it('never leaks another user messages', async () => {
    const alice = await signUp(app);
    const bob = await signUp(app, { email: 'bob@example.com' });

    await send(alice.accessToken, { message: 'How do refunds work?' });

    const res = await request(app)
      .get('/api/chat/history')
      .set('Authorization', `Bearer ${bob.accessToken}`);

    expect(res.body.messages).toHaveLength(0);
  });

  it('refuses to scope the log to a thread the caller does not own', async () => {
    const alice = await signUp(app);
    const bob = await signUp(app, { email: 'bob@example.com' });
    const bobThread = await Conversation.create({ userId: bob.userId, title: 'Bob thread' });

    const res = await request(app)
      .get(`/api/chat/history?conversationId=${bobThread._id}`)
      .set('Authorization', `Bearer ${alice.accessToken}`);

    expect(res.status).toBe(404);
  });

  it('narrows the log to one thread when asked', async () => {
    const user = await signUp(app);
    const first = await send(user.accessToken, { message: 'How do refunds work?' });
    await send(user.accessToken, { message: 'How do I export my data?' });

    const res = await request(app)
      .get(`/api/chat/history?conversationId=${first.body.conversation.id}`)
      .set('Authorization', `Bearer ${user.accessToken}`);

    expect(res.body.messages).toHaveLength(2);
    expect(
      res.body.messages.every(
        (m: { conversationId: string }) => m.conversationId === first.body.conversation.id,
      ),
    ).toBe(true);
  });

  it('pages with a cursor without repeating or dropping an entry', async () => {
    const user = await signUp(app);
    await send(user.accessToken, { message: 'How do refunds work?' });
    await send(user.accessToken, { message: 'How do I export my data?' });

    const first = await request(app)
      .get('/api/chat/history?limit=2')
      .set('Authorization', `Bearer ${user.accessToken}`);

    expect(first.body.messages).toHaveLength(2);
    expect(first.body.nextCursor).toBeTruthy();

    const second = await request(app)
      .get(`/api/chat/history?limit=2&cursor=${first.body.nextCursor}`)
      .set('Authorization', `Bearer ${user.accessToken}`);

    const ids = [...first.body.messages, ...second.body.messages].map((m: { id: string }) => m.id);
    expect(new Set(ids).size).toBe(4);
  });

  it('rejects a malformed cursor', async () => {
    const user = await signUp(app);

    const res = await request(app)
      .get('/api/chat/history?cursor=not-an-id')
      .set('Authorization', `Bearer ${user.accessToken}`);

    expect(res.status).toBe(400);
  });

  it('requires authentication', async () => {
    const res = await request(app).get('/api/chat/history');
    expect(res.status).toBe(401);
  });
});

describe('greetings and courtesy', () => {
  it('greets back and offers what it can help with, instead of refusing', async () => {
    const user = await signUp(app);
    const res = await send(user.accessToken, { message: 'hi' });

    expect(res.status).toBe(200);
    const answer = res.body.assistantMessage.content;

    // The old behaviour: retrieval finds nothing for "hi", so the agent
    // reported having no documentation covering it and offered a human. That
    // was the first thing every customer saw.
    expect(answer).not.toMatch(/no documentation covering|don't have (any )?documentation/i);
    expect(answer).toMatch(/hello/i);
    expect(answer).toMatch(/Refunds and Cancellation/);
    expect(answer).toMatch(/what can i help/i);
  });

  it('greets by first name', async () => {
    const user = await signUp(app, { name: 'Ada Lovelace' });
    const res = await send(user.accessToken, { message: 'hello' });

    expect(res.body.assistantMessage.content).toMatch(/Hello Ada\b/);
    expect(res.body.assistantMessage.content).not.toMatch(/Lovelace/);
  });

  it('costs no upstream call and no daily quota', async () => {
    const user = await signUp(app);
    await send(user.accessToken, { message: 'hi' });

    const quota = await request(app)
      .get('/api/chat/quota')
      .set('Authorization', `Bearer ${user.accessToken}`);

    expect(quota.body.used).toBe(0);
  });

  it('still answers a question that merely opens politely', async () => {
    const user = await signUp(app);
    const res = await send(user.accessToken, {
      message: 'hi, how long do I have to ask for a refund?',
    });

    expect(res.body.assistantMessage.content).toContain('14 days');
    expect(res.body.assistantMessage.citations.length).toBeGreaterThan(0);
  });

  it('does not title a thread after the greeting that opened it', async () => {
    const user = await signUp(app);
    const res = await send(user.accessToken, { message: 'hey' });

    expect(res.body.conversation.title).toBe('New conversation');
  });

  it('does not let repeated greetings trip the handoff', async () => {
    const user = await signUp(app);
    const first = await send(user.accessToken, { message: 'hi' });
    await send(user.accessToken, {
      message: 'hello',
      conversationId: first.body.conversation.id,
    });
    await send(user.accessToken, {
      message: 'hey there',
      conversationId: first.body.conversation.id,
    });

    await expect(Ticket.countDocuments({ userId: user.userId })).resolves.toBe(0);
  });

  it('acknowledges thanks without a documentation lookup', async () => {
    const user = await signUp(app);
    const res = await send(user.accessToken, { message: 'thanks!' });

    expect(res.body.assistantMessage.content).toMatch(/welcome/i);
    expect(res.body.assistantMessage.citations).toHaveLength(0);
  });
});
