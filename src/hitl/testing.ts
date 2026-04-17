import { configureHitl } from './config.js';
import { approveStep, startWorkflow } from './runtime.js';
import { MemoryStore } from './store/memory.js';
import type { HITLWorkflow } from './HITLWorkflow.js';
import type { WorkflowRun } from './types.js';

/**
 * Deterministic integration tests: in-memory store + helpers that mirror the public API.
 */
export class TestOrchestrator {
  readonly store: MemoryStore;

  constructor() {
    this.store = new MemoryStore();
    configureHitl(this.store);
  }

  start<TInput, TOutput>(
    workflow: HITLWorkflow<TInput, TOutput>,
    options: { input: TInput; workflowId?: string }
  ): Promise<WorkflowRun<TOutput>> {
    if (workflow.store !== this.store) {
      throw new Error('TestOrchestrator: workflow must use `orch.store` as its StateStore');
    }
    return startWorkflow(workflow, options);
  }

  approve(
    workflowId: string,
    stepId: string,
    body: { decision: 'approve' | 'reject'; approvedBy: string; comment?: string }
  ): Promise<void> {
    return approveStep(workflowId, { stepId, ...body });
  }
}
