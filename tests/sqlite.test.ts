import { afterAll, describe, expect, it } from 'vitest';
import { approval } from '../src/hitl/approval.js';
import { HITLWorkflow } from '../src/hitl/HITLWorkflow.js';
import { startWorkflow } from '../src/hitl/runtime.js';
import { SQLiteStore } from '../src/hitl/store/sqlite.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

describe('SQLiteStore', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hitl-sqlite-'));
  const dbPath = join(dir, 'wf.db');
  const store = new SQLiteStore(dbPath);

  afterAll(() => {
    store.close();
    try {
      rmSync(dir, { recursive: true });
    } catch {
      /* ignore */
    }
  });

  it('persists paused workflow and reloads state', async () => {
    const wf = new HITLWorkflow<{ x: number }, string>({
      name: 'sqlite-demo',
      store,
    })
      .step('a', async () => 'ok')
      .step('g', approval({ title: 't', description: 'd' }));

    const run = await startWorkflow(wf, { input: { x: 1 }, workflowId: 'wf-sqlite-1' });
    expect(run.status).toBe('paused');

    const loaded = await store.loadWorkflowState('wf-sqlite-1');
    expect(loaded?.status).toBe('paused');
    expect(loaded?.workflowName).toBe('sqlite-demo');
  });
});
