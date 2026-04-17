import { describe, expect, it } from 'vitest';
import { approval } from '../src/hitl/approval.js';
import { HITLWorkflow } from '../src/hitl/HITLWorkflow.js';
import { TestOrchestrator } from '../src/hitl/testing.js';

describe('TestOrchestrator integration', () => {
  it('pauses at approval then completes on approve', async () => {
    const orch = new TestOrchestrator();
    const wf = new HITLWorkflow<{ n: number }, number>({
      name: 'test-add',
      store: orch.store,
    })
      .step('one', async () => 1)
      .step(
        'gate',
        approval({
          title: 'ok?',
          description: 'approve pls',
          requiredApprovers: 1,
        })
      )
      .step('two', async (ctx) => (ctx.prevStep as number) + (ctx.approval?.decision === 'approve' ? 1 : 0));

    const run = await orch.start(wf, { input: { n: 0 } });
    expect(run.status).toBe('paused');

    await orch.approve(run.workflowId, 'gate', { decision: 'approve', approvedBy: 'test' });

    const result = await run.waitForCompletion();
    expect(result).toBe(2);
  });

  it('rejects and still runs following step', async () => {
    const orch = new TestOrchestrator();
    const wf = new HITLWorkflow<{ id: string }, { ok: boolean }>({
      name: 'test-reject',
      store: orch.store,
    })
      .step('a', async () => ({ x: 1 }))
      .step(
        'g',
        approval({ title: 't', description: 'd' })
      )
      .step('b', async (ctx) => ({ ok: ctx.approval?.decision === 'approve' }));

    const run = await orch.start(wf, { input: { id: 'x' } });
    await orch.approve(run.workflowId, 'g', { decision: 'reject', approvedBy: 'u' });
    const result = await run.waitForCompletion();
    expect(result.ok).toBe(false);
  });
});
