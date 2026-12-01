import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../../middleware/requireAuth';
import { validate } from '../../middleware/validate';
import { getDashboardMetrics } from './metrics.service';

export const metricsRouter = Router();

// Aggregates span every account, so this is the one place in the API that is
// not scoped to the caller. The role check is what stands in for that.
metricsRouter.use(requireAuth, requireRole('admin'));

const rangeSchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(14),
});

metricsRouter.get(
  '/',
  validate(rangeSchema, 'query'),
  async (req: Request, res: Response) => {
    const { days } = req.query as unknown as { days: number };
    res.json(await getDashboardMetrics(days));
  },
);
