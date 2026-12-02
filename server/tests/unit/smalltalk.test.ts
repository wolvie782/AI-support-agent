import { describe, expect, it } from 'vitest';
import { detectSmallTalk } from '../../src/modules/chat/smalltalk.service';

describe('detectSmallTalk', () => {
  it('recognises plain greetings', () => {
    for (const text of ['hi', 'Hi', 'hey', 'hellooo', 'hi there', 'Good morning', 'yo', 'howdy']) {
      expect(detectSmallTalk(text), text).toBe('greeting');
    }
  });

  it('recognises thanks and goodbyes', () => {
    expect(detectSmallTalk('thanks!')).toBe('thanks');
    expect(detectSmallTalk('thank you so much')).toBe('thanks');
    expect(detectSmallTalk('bye')).toBe('farewell');
    expect(detectSmallTalk("that's all")).toBe('farewell');
  });

  it('recognises someone asking what it can do', () => {
    expect(detectSmallTalk('what can you do?')).toBe('capabilities');
    expect(detectSmallTalk('who are you')).toBe('capabilities');
    expect(detectSmallTalk('how can you help me')).toBe('capabilities');
  });

  it('treats how are you as courtesy', () => {
    expect(detectSmallTalk('how are you?')).toBe('greeting');
  });

  /**
   * The important half. A polite opener in front of a real question must not
   * swallow the question, or the customer gets a cheery hello and no answer.
   */
  it('does not claim a question that merely opens politely', () => {
    expect(detectSmallTalk('hi, how do I get a refund?')).toBeNull();
    expect(detectSmallTalk('hello there, what does the Team plan cost?')).toBeNull();
    expect(detectSmallTalk('thanks, but how do I cancel?')).toBeNull();
    expect(detectSmallTalk('hey can you explain the refund window')).toBeNull();
  });

  it('leaves ordinary questions alone', () => {
    expect(detectSmallTalk('How long do I have to ask for a refund?')).toBeNull();
    expect(detectSmallTalk('E_QUOTA_EXCEEDED')).toBeNull();
    expect(detectSmallTalk('my files are stuck syncing')).toBeNull();
  });

  it('ignores a long message that happens to start with a greeting word', () => {
    const long = `hi ${'please help with my billing problem '.repeat(4)}`;
    expect(detectSmallTalk(long)).toBeNull();
  });

  it('handles an empty message', () => {
    expect(detectSmallTalk('   ')).toBeNull();
  });
});
