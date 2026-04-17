import type { ApprovalRequest, StateStore, WorkflowState } from '../types.js';

export class MemoryStore implements StateStore {
  private workflows = new Map<string, WorkflowState>();
  private approvals = new Map<string, ApprovalRequest>();

  private approvalKey(workflowId: string, stepId: string): string {
    return `${workflowId}::${stepId}`;
  }

  async saveWorkflowState(workflowId: string, state: WorkflowState): Promise<void> {
    this.workflows.set(workflowId, structuredClone(state) as WorkflowState);
  }

  async loadWorkflowState(workflowId: string): Promise<WorkflowState | null> {
    const s = this.workflows.get(workflowId);
    return s ? (structuredClone(s) as WorkflowState) : null;
  }

  async saveApprovalRequest(request: ApprovalRequest): Promise<void> {
    const copy = structuredClone(request) as ApprovalRequest;
    this.approvals.set(this.approvalKey(request.workflowId, request.stepId), copy);
  }

  async getPendingApproval(workflowId: string, stepId: string): Promise<ApprovalRequest | null> {
    const r = this.approvals.get(this.approvalKey(workflowId, stepId));
    if (!r || r.status !== 'pending') return null;
    return structuredClone(r) as ApprovalRequest;
  }

  async updateApproval(
    workflowId: string,
    stepId: string,
    patch: Partial<Pick<ApprovalRequest, 'decisions' | 'status'>>
  ): Promise<void> {
    const key = this.approvalKey(workflowId, stepId);
    const r = this.approvals.get(key);
    if (!r) return;
    if (patch.decisions) r.decisions = patch.decisions;
    if (patch.status) r.status = patch.status;
    this.approvals.set(key, r);
  }

  async listPendingApprovals(): Promise<ApprovalRequest[]> {
    return [...this.approvals.values()].filter((a) => a.status === 'pending');
  }
}
