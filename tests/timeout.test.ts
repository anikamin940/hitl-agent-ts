import { describe, expect, it } from 'vitest';
import { approval } from '../src/hitl/approval.js';
import { HITLWorkflow } from '../src/hitl/HITLWorkflow.js';
import { startWorkflow } from '../src/hitl/runtime.js';
import { MemoryStore } from '../src/hitl/store/memory.js';

describe('approval timeout', () => {
  it('marks workflow timed out when no approval', async () => {
    const store = new MemoryStore();
    const wf = new HITLWorkflow<Record<string, never>, string>({
      name: 'to',
      store,
    }).step(
      'wait',
      approval({
        title: 't',
        description: 'd',
        timeout: '150ms',
        onTimeout: 'reject',
      })
    );

    const run = await startWorkflow(wf, { input: {} });
    expect(run.status).toBe('paused');

    await expect(run.waitForCompletion()).rejects.toThrow(/timed out|Approval timed out/i);

    const st = await store.loadWorkflowState(run.workflowId);
    expect(st?.status).toBe('timeout');
  });
});
