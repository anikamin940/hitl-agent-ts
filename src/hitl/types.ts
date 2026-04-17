/** Parse strings like '24h', '30m', '45s', '500ms', '1d' into milliseconds. */
export function parseTimeoutMs(spec: string): number {
  const m = /^(\d+)(ms|s|m|h|d)$/i.exec(spec.trim());
  if (!m) {
    throw new Error(`Invalid timeout: "${spec}". Use e.g. 30m, 24h, 45s, 500ms, 1d`);
  }
  const n = parseInt(m[1], 10);
  const u = m[2].toLowerCase();
  const mult: Record<string, number> = {
    ms: 1,
    s: 1000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
  };
  return n * mult[u]!;
}

export type WorkflowStatus = 'running' | 'paused' | 'completed' | 'failed' | 'timeout';

export interface ApprovalDecisionRecord {
  decision: 'approve' | 'reject';
  approvedBy: string;
  comment?: string;
  at: string;
}

export interface PersistedApprovalState {
  stepId: string;
  requestId: string;
  title: string;
  description: string;
  requiredApprovers: number;
  decisions: ApprovalDecisionRecord[];
  deadlineIso?: string;
  onTimeout?: 'reject' | 'escalate' | 'retry';
  escalateNotify?: { slack?: string; email?: string; webhook?: string };
  notify?: { slack?: string; email?: string; webhook?: string };
}

export interface WorkflowState<TInput = unknown> {
  workflowId: string;
  workflowName: string;
  input: TInput;
  status: WorkflowStatus;
  currentStepIndex: number;
  /** Last output from a non-approval step (drives `ctx.prevStep`). */
  lastRegularStepOutput: unknown;
  /** Named step outputs for debugging / resume. */
  stepOutputs: Record<string, unknown>;
  pendingApproval?: PersistedApprovalState;
  /** Set after an approval gate completes (before the following step runs). */
  lastApproval?: {
    stepId: string;
    decision: 'approve' | 'reject';
    comment?: string;
    /** Users who participated in the final outcome */
    decidedBy: string[];
  };
  error?: string;
  /** Result when status is completed */
  result?: unknown;
}

export interface StepContext<TInput = unknown> {
  input: TInput;
  workflowId: string;
  /** Output of the previous regular (non-approval) step. */
  prevStep: unknown;
  /** Present on steps after an approval gate has completed. */
  approval?: {
    decision: 'approve' | 'reject';
    comment?: string;
    approvedBy?: string;
  };
}

export interface ApprovalStepConfig {
  title: string | ((ctx: StepContext) => string);
  description: string | ((ctx: StepContext) => string);
  timeout?: string;
  requiredApprovers?: number;
  notify?: { slack?: string; email?: string; webhook?: string };
  onTimeout?: 'reject' | 'escalate' | 'retry';
  escalateTo?: { slack?: string; email?: string; webhook?: string };
}

export interface ApprovalRequest {
  id: string;
  workflowId: string;
  stepId: string;
  workflowName: string;
  title: string;
  description: string;
  status: 'pending' | 'approved' | 'rejected' | 'timeout';
  requiredApprovers: number;
  decisions: ApprovalDecisionRecord[];
  createdAt: string;
  deadlineIso?: string;
}

export type NotifierFn = (request: ApprovalRequest, meta: { resumeHint: string }) => Promise<void>;

export interface StateStore {
  saveWorkflowState(workflowId: string, state: WorkflowState): Promise<void>;
  loadWorkflowState(workflowId: string): Promise<WorkflowState | null>;
  saveApprovalRequest(request: ApprovalRequest): Promise<void>;
  getPendingApproval(workflowId: string, stepId: string): Promise<ApprovalRequest | null>;
  updateApproval(
    workflowId: string,
    stepId: string,
    patch: Partial<Pick<ApprovalRequest, 'decisions' | 'status'>>
  ): Promise<void>;
  listPendingApprovals(): Promise<ApprovalRequest[]>;
}

export type WorkflowRunStatus = 'running' | 'paused' | 'completed' | 'failed' | 'timeout';

export interface WorkflowRun<TOutput = unknown> {
  workflowId: string;
  currentStep: string;
  status: WorkflowRunStatus;
  waitForCompletion(): Promise<TOutput>;
}
