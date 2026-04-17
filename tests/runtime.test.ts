import { afterEach, describe, expect, it } from 'vitest';
import { configureHitl, resetConfiguredStore } from '../src/hitl/config.js';
import { getPendingApprovals } from '../src/hitl/runtime.js';
import { MemoryStore } from '../src/hitl/store/memory.js';

afterEach(() => {
  resetConfiguredStore();
});

describe('getPendingApprovals', () => {
  it('filters by approvedBy with explicit store', async () => {
    const store = new MemoryStore();
    await store.saveApprovalRequest({
      id: 'r1',
      workflowId: 'w1',
      stepId: 's1',
      workflowName: 'n',
      title: 't',
      description: 'd',
      status: 'pending',
      requiredApprovers: 1,
      decisions: [{ decision: 'approve', approvedBy: 'alice', at: new Date().toISOString() }],
      createdAt: new Date().toISOString(),
    });

    const onlyAlice = await getPendingApprovals(store, { approvedBy: 'alice' });
    expect(onlyAlice.length).toBe(1);

    const onlyBob = await getPendingApprovals(store, { approvedBy: 'bob' });
    expect(onlyBob.length).toBe(0);
  });

  it('uses second-arg filter when first arg is omitted and configureHitl was set', async () => {
    const store = new MemoryStore();
    configureHitl(store);

    await store.saveApprovalRequest({
      id: 'r2',
      workflowId: 'w2',
      stepId: 's1',
      workflowName: 'n',
      title: 't',
      description: 'd',
      status: 'pending',
      requiredApprovers: 1,
      decisions: [{ decision: 'approve', approvedBy: 'carol', at: new Date().toISOString() }],
      createdAt: new Date().toISOString(),
    });

    const filtered = await getPendingApprovals(undefined, { approvedBy: 'carol' });
    expect(filtered.length).toBe(1);

    const none = await getPendingApprovals(undefined, { approvedBy: 'dave' });
    expect(none.length).toBe(0);
  });
});
