import express from 'express';
import { configureHitl } from '../hitl/config.js';
import { approveStep, getPendingApprovals } from '../hitl/runtime.js';
import { MemoryStore } from '../hitl/store/memory.js';
import { PostgresStore } from '../hitl/store/postgres.js';
import type { StateStore } from '../hitl/types.js';

/**
 * Minimal REST API for approvals. Use the same Node process that runs your workflows
 * so `approveStep` can find the active run (see README).
 */
export function createApprovalServer(options: { store: StateStore }) {
  configureHitl(options.store);
  const app = express();
  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/pending', async (_req, res) => {
    try {
      const list = await getPendingApprovals(options.store);
      res.json({ pending: list });
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  app.post('/api/approve', async (req, res) => {
    try {
      const { workflowId, stepId, decision, comment, userId } = req.body ?? {};
      if (!workflowId || !stepId || !decision || !userId) {
        res.status(400).json({ error: 'workflowId, stepId, decision, and userId are required' });
        return;
      }
      if (decision !== 'approve' && decision !== 'reject') {
        res.status(400).json({ error: 'decision must be approve or reject' });
        return;
      }
      await approveStep(workflowId, {
        stepId,
        decision,
        comment,
        approvedBy: userId,
      });
      res.json({ ok: true });
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  return app;
}

const port = Number(process.env.PORT ?? 3000);
const store: StateStore =
  process.env.DATABASE_URL && process.env.DATABASE_URL.length > 0
    ? new PostgresStore(process.env.DATABASE_URL)
    : new MemoryStore();
const app = createApprovalServer({ store });
app.listen(port, () => {
  console.log(`[hitl] Approval API listening on http://127.0.0.1:${port}`);
});
