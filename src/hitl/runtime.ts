import { configureHitl, getConfiguredStore } from './config.js';
import { getRunOwner, HITLWorkflow } from './HITLWorkflow.js';
import type { ApprovalRequest, StateStore, WorkflowRun } from './types.js';

function isStateStore(x: unknown): x is StateStore {
  return (
    typeof x === 'object' &&
    x !== null &&
    typeof (x as StateStore).listPendingApprovals === 'function'
  );
}

export async function startWorkflow<TInput, TOutput>(
  workflow: HITLWorkflow<TInput, TOutput>,
  options: { input: TInput; workflowId?: string }
): Promise<WorkflowRun<TOutput>> {
  configureHitl(workflow.store);
  return workflow.run(options.input, { workflowId: options.workflowId });
}

export async function approveStep(
  workflowId: string,
  approval: {
    stepId: string;
    decision: 'approve' | 'reject';
    comment?: string;
    approvedBy: string;
  }
): Promise<void> {
  const owner = getRunOwner(workflowId);
  if (!owner) {
    throw new Error(
      `No active run for workflow "${workflowId}". Approve in the same process that started the run (or call workflow.resume(workflowId) after restart, then approve).`
    );
  }
  await owner.submitApproval(workflowId, approval);
}

/**
 * - `getPendingApprovals(store)` / `getPendingApprovals(store, { approvedBy })` — explicit store
 * - `getPendingApprovals({ approvedBy })` / `getPendingApprovals(undefined, { approvedBy })` — uses `configureHitl(store)`
 */
export async function getPendingApprovals(
  storeOrFilter?: StateStore | { approvedBy?: string },
  maybeFilter?: { approvedBy?: string }
): Promise<ApprovalRequest[]> {
  let store: StateStore;
  let filter: { approvedBy?: string } | undefined;

  if (isStateStore(storeOrFilter)) {
    store = storeOrFilter;
    filter = maybeFilter;
  } else {
    const s = getConfiguredStore();
    if (!s) {
      throw new Error('Pass a StateStore to getPendingApprovals(store) or call configureHitl(store) first.');
    }
    store = s;
    filter = storeOrFilter !== undefined && storeOrFilter !== null
      ? (storeOrFilter as { approvedBy?: string })
      : maybeFilter;
  }

  const list = await store.listPendingApprovals();
  if (filter?.approvedBy) {
    return list.filter((r) => r.decisions.some((d) => d.approvedBy === filter.approvedBy));
  }
  return list;
}
