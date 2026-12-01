import { Router, type Request, type Response } from 'express';
import {
  objectIdSchema,
  paginationQuerySchema,
  renameConversationSchema,
  setFeedbackSchema,
} from '@support/shared';
import { z } from 'zod';
import { currentUserId, requireAuth } from '../../middleware/requireAuth';
import { pathParam } from '../../utils/http';
import { validate } from '../../middleware/validate';
import {
  deleteConversation,
  getConversationWithMessages,
  listConversations,
  renameConversation,
  setMessageFeedback,
} from './conversation.service';

export const conversationRouter = Router();

conversationRouter.use(requireAuth);

const idParams = z.object({ id: objectIdSchema });

conversationRouter.get(
  '/',
  validate(paginationQuerySchema, 'query'),
  async (req: Request, res: Response) => {
    const { limit, cursor } = req.query as unknown as { limit: number; cursor?: string };
    res.json(await listConversations(currentUserId(req), limit, cursor));
  },
);

conversationRouter.get(
  '/:id',
  validate(idParams, 'params'),
  async (req: Request, res: Response) => {
    res.json(await getConversationWithMessages(pathParam(req, 'id'), currentUserId(req)));
  },
);

conversationRouter.patch(
  '/:id',
  validate(idParams, 'params'),
  validate(renameConversationSchema),
  async (req: Request, res: Response) => {
    const { title } = req.body as { title: string };
    res.json(await renameConversation(pathParam(req, 'id'), currentUserId(req), title));
  },
);

conversationRouter.delete(
  '/:id',
  validate(idParams, 'params'),
  async (req: Request, res: Response) => {
    await deleteConversation(pathParam(req, 'id'), currentUserId(req));
    res.status(204).end();
  },
);

export const messageRouter = Router();

messageRouter.use(requireAuth);

messageRouter.patch(
  '/:id/feedback',
  validate(idParams, 'params'),
  validate(setFeedbackSchema),
  async (req: Request, res: Response) => {
    const { feedback } = req.body as { feedback: 'up' | 'down' | null };
    res.json(await setMessageFeedback(pathParam(req, 'id'), currentUserId(req), feedback));
  },
);
