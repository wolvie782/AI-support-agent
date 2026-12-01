import type { Types } from 'mongoose';
import { Conversation } from '../../db/models/Conversation';
import { Message } from '../../db/models/Message';
import { Ticket } from '../../db/models/Ticket';
import { logger } from '../../config/logger';

export type EscalationReason = 'requested' | 'frustration' | 'unanswered';

const ASKS_FOR_HUMAN =
  /\b(human|real person|actual person|someone real|live agent|agent|representative|rep|support team|speak to (someone|a person)|talk to (someone|a person)|escalate)\b/i;

const FRUSTRATED =
  /\b(useless|terrible|awful|ridiculous|unacceptable|frustrat\w*|angry|furious|fed up|waste of (my )?time|not helping|still broken|third time|again and again)\b/i;

/**
 * A real support agent escalates. Deciding when is a judgement call, so this
 * deliberately prefers explicit signals over inference: a direct request, or
 * clear frustration, or the assistant visibly failing to answer more than once.
 *
 * Guessing more aggressively than that produces tickets nobody asked for,
 * which is worse for the user than one extra exchange.
 */
export function detectEscalation(
  message: string,
  consecutiveUngrounded: number,
): EscalationReason | null {
  if (ASKS_FOR_HUMAN.test(message)) return 'requested';
  if (FRUSTRATED.test(message)) return 'frustration';
  if (consecutiveUngrounded >= 2) return 'unanswered';
  return null;
}

/** How many of the most recent assistant replies in a row failed to find anything. */
export async function countConsecutiveUngrounded(
  conversationId: Types.ObjectId,
  userId: string,
): Promise<number> {
  const recent = await Message.find({ conversationId, userId, role: 'assistant' })
    .sort({ createdAt: -1, _id: -1 })
    .limit(5)
    .select('citations');

  let streak = 0;
  for (const message of recent) {
    if (message.citations.length) break;
    streak += 1;
  }

  return streak;
}

const REASON_COPY: Record<EscalationReason, string> = {
  requested: 'You asked to speak to a person.',
  frustration: 'This conversation was not going well.',
  unanswered: 'The assistant could not answer from the documentation.',
};

export interface EscalationOutcome {
  ticketId: string;
  reason: EscalationReason;
  note: string;
}

export async function escalate(
  conversationId: Types.ObjectId,
  userId: string,
  reason: EscalationReason,
  subject: string,
  transcript: string,
): Promise<EscalationOutcome | null> {
  try {
    // The partial unique index on open tickets makes this a no-op when the
    // conversation already has one waiting, so repeating yourself does not
    // create duplicates for whoever picks it up.
    const ticket = await Ticket.create({
      userId,
      conversationId,
      subject: subject.slice(0, 200),
      summary: `${REASON_COPY[reason]}\n\n${transcript}`.slice(0, 2000),
      reason,
      priority: reason === 'frustration' ? 'high' : 'normal',
    });

    await Conversation.updateOne(
      { _id: conversationId, userId },
      { $set: { status: 'escalated' } },
    );

    return {
      ticketId: String(ticket._id),
      reason,
      note: "I've passed this to a human on the support team. They'll pick it up and email you, usually within one business day.",
    };
  } catch (err) {
    if ((err as { code?: number }).code === 11000) {
      logger.debug({ conversationId }, 'conversation already has an open ticket');
      return null;
    }
    throw err;
  }
}
