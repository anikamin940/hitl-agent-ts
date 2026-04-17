import { randomUUID } from 'node:crypto';
import { isApprovalMarker, type ApprovalMarker } from './approval.js';
import { consoleNotifier, createCompositeNotifier } from './notifiers/index.js';
import type {
  ApprovalDecisionRecord,
  ApprovalRequest,
  ApprovalStepConfig,
  NotifierFn,
  StateStore,
  StepContext,
  WorkflowRun,
  WorkflowState,
} from './types.js';
import { parseTimeoutMs } from './types.js';

type StepHandler = (ctx: StepContext) => Promise<unknown>;

type InternalStep =
  | { kind: 'handler'; name: string; handler: StepHandler }
  | { kind: 'approval'; name: string; config: ApprovalStepConfig };

export interface HITLWorkflowConfig {
  name: string;
  store: StateStore;
  /** Optional global notifier; step-level `notify` merges with this. */
  notifier?: NotifierFn;
}

type CompletionWaiter = {
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
};

const runOwners = new Map<string, HITLWorkflow<unknown, unknown>>();

export class HITLWorkflow<TInput = unknown, TOutput = unknown> {
  readonly name: string;
  readonly store: StateStore;
  private readonly baseNotifier?: NotifierFn;
  private steps: InternalStep[] = [];
  private completionByRun = new Map<string, CompletionWaiter>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(config: HITLWorkflowConfig) {
    this.name = config.name;
    this.store = config.store;
    this.baseNotifier = config.notifier;
  }

  step<T>(name: string, handler: StepHandler): this;
  step(name: string, marker: ApprovalMarker): this;
  step(name: string, handlerOrMarker: StepHandler | ApprovalMarker): this {
    if (isApprovalMarker(handlerOrMarker)) {
      this.steps.push({ kind: 'approval', name, config: handlerOrMarker.config });
    } else {
      this.steps.push({ kind: 'handler', name, handler: handlerOrMarker });
    }
    return this;
  }

  private buildContext(state: WorkflowState<TInput>): StepContext<TInput> {
    const la = state.lastApproval;
    return {
      input: state.input,
      workflowId: state.workflowId,
      prevStep: state.lastRegularStepOutput,
      approval:
        la && la.decision
          ? {
              decision: la.decision,
              comment: la.comment,
              approvedBy: la.decidedBy[0],
            }
          : undefined,
    };
  }

  private async notifyApproval(
    request: ApprovalRequest,
    stepConfig: ApprovalStepConfig,
    resumeHint: string
  ): Promise<void> {
    const n = createCompositeNotifier(
      this.baseNotifier ?? consoleNotifier(),
      stepConfig.notify
    );
    if (n) await n(request, { resumeHint });
  }

  private clearTimer(workflowId: string): void {
    const t = this.timers.get(workflowId);
    if (t) {
      clearTimeout(t);
      this.timers.delete(workflowId);
    }
  }

  private scheduleTimeout(
    state: WorkflowState<TInput>,
    stepIndex: number,
    stepConfig: ApprovalStepConfig,
    request: ApprovalRequest
  ): void {
    this.clearTimer(state.workflowId);
    if (!stepConfig.timeout) return;
    let ms: number;
    try {
      ms = parseTimeoutMs(stepConfig.timeout);
    } catch {
      return;
    }
    const deadline = new Date(Date.now() + ms).toISOString();
    state.pendingApproval = {
      ...state.pendingApproval!,
      deadlineIso: deadline,
    };
    void this.store.saveWorkflowState(state.workflowId, state as WorkflowState);
    void this.store.saveApprovalRequest(request);

    const timer = setTimeout(() => {
      void this.handleTimeout(state.workflowId, stepIndex, stepConfig).catch((e) =>
        console.error('[hitl] timeout handler error', e)
      );
    }, ms);
    this.timers.set(state.workflowId, timer);
  }

  private async handleTimeout(
    workflowId: string,
    stepIndex: number,
    stepConfig: ApprovalStepConfig
  ): Promise<void> {
    const state = (await this.store.loadWorkflowState(workflowId)) as WorkflowState<TInput> | null;
    if (!state || state.status !== 'paused' || !state.pendingApproval) return;

    const action = stepConfig.onTimeout ?? 'reject';
    if (action === 'escalate' && stepConfig.escalateTo) {
      const esc = createCompositeNotifier(undefined, stepConfig.escalateTo);
      const req = (await this.store.getPendingApproval(workflowId, state.pendingApproval.stepId)) ?? {
        id: state.pendingApproval.requestId,
        workflowId,
        stepId: state.pendingApproval.stepId,
        workflowName: this.name,
        title: state.pendingApproval.title,
        description: state.pendingApproval.description,
        status: 'pending' as const,
        requiredApprovers: state.pendingApproval.requiredApprovers,
        decisions: state.pendingApproval.decisions ?? [],
        createdAt: new Date().toISOString(),
        deadlineIso: state.pendingApproval.deadlineIso,
      };
      if (esc) await esc(req, { resumeHint: '(escalated — still pending)' });
      this.scheduleTimeout(state, stepIndex, stepConfig, req);
      return;
    }

    if (action === 'retry') {
      const req = await this.store.getPendingApproval(workflowId, state.pendingApproval.stepId);
      if (req) {
        this.scheduleTimeout(state, stepIndex, stepConfig, req);
      }
      return;
    }

    await this.store.updateApproval(workflowId, state.pendingApproval.stepId, {
      status: 'timeout',
      decisions: state.pendingApproval.decisions,
    });
    state.status = 'timeout';
    state.pendingApproval = undefined;
    state.error = 'Approval timed out';
    await this.store.saveWorkflowState(workflowId, state as WorkflowState);
    this.clearTimer(workflowId);
    runOwners.delete(workflowId);
    const w = this.completionByRun.get(workflowId);
    if (w) {
      this.completionByRun.delete(workflowId);
      w.reject(new Error('Approval timed out'));
    }
  }

  private async runFromIndex(
    initial: WorkflowState<TInput>,
    startIndex: number
  ): Promise<{ paused: boolean; currentStep: string; result?: unknown }> {
    let state = initial;
    let i = startIndex;

    if (this.steps.length === 0) {
      initial.status = 'completed';
      initial.result = undefined;
      await this.store.saveWorkflowState(initial.workflowId, initial as WorkflowState);
      runOwners.delete(initial.workflowId);
      const w = this.completionByRun.get(initial.workflowId);
      if (w) {
        this.completionByRun.delete(initial.workflowId);
        w.resolve(undefined);
      }
      return { paused: false, currentStep: '(empty)', result: undefined };
    }

    while (i < this.steps.length) {
      const def = this.steps[i]!;

      if (def.kind === 'handler') {
        try {
          const ctx = this.buildContext(state);
          const out = await def.handler(ctx);
          state.lastRegularStepOutput = out;
          state.stepOutputs[def.name] = out;
          state.currentStepIndex = i + 1;
          state.status = 'running';
          await this.store.saveWorkflowState(state.workflowId, state as WorkflowState);
        } catch (err) {
          state.status = 'failed';
          state.error = err instanceof Error ? err.message : String(err);
          await this.store.saveWorkflowState(state.workflowId, state as WorkflowState);
          this.clearTimer(state.workflowId);
          runOwners.delete(state.workflowId);
          const w = this.completionByRun.get(state.workflowId);
          if (w) {
            this.completionByRun.delete(state.workflowId);
            w.reject(err);
          }
          throw err;
        }
        i += 1;
        continue;
      }

      const ctx = this.buildContext(state);
      const cfg = def.config;
      const title = typeof cfg.title === 'function' ? cfg.title(ctx) : cfg.title;
      const description = typeof cfg.description === 'function' ? cfg.description(ctx) : cfg.description;
      const requestId = randomUUID();
      const required = Math.max(1, cfg.requiredApprovers ?? 1);

      const request: ApprovalRequest = {
        id: requestId,
        workflowId: state.workflowId,
        stepId: def.name,
        workflowName: this.name,
        title,
        description,
        status: 'pending',
        requiredApprovers: required,
        decisions: [],
        createdAt: new Date().toISOString(),
      };

      state.pendingApproval = {
        stepId: def.name,
        requestId,
        title,
        description,
        requiredApprovers: required,
        decisions: [] as ApprovalDecisionRecord[],
        onTimeout: cfg.onTimeout,
        escalateNotify: cfg.escalateTo,
        notify: cfg.notify,
      };
      state.status = 'paused';
      state.currentStepIndex = i;
      await this.store.saveWorkflowState(state.workflowId, state as WorkflowState);
      await this.store.saveApprovalRequest(request);

      const resumeHint = `POST /api/approve with workflowId=${state.workflowId}, stepId=${def.name}`;
      await this.notifyApproval(request, cfg, resumeHint);
      this.scheduleTimeout(state, i, cfg, request);

      return { paused: true, currentStep: def.name };
    }

    state.status = 'completed';
    state.result = state.lastRegularStepOutput as unknown;
    await this.store.saveWorkflowState(state.workflowId, state as WorkflowState);
    this.clearTimer(state.workflowId);
    runOwners.delete(state.workflowId);
    const w = this.completionByRun.get(state.workflowId);
    if (w) {
      this.completionByRun.delete(state.workflowId);
      w.resolve(state.result);
    }
    return { paused: false, currentStep: '(done)', result: state.result };
  }

  async run(input: TInput, options?: { workflowId?: string }): Promise<WorkflowRun<TOutput>> {
    const workflowId = options?.workflowId ?? randomUUID();
    const state: WorkflowState<TInput> = {
      workflowId,
      workflowName: this.name,
      input,
      status: 'running',
      currentStepIndex: 0,
      lastRegularStepOutput: undefined,
      stepOutputs: {},
    };

    await this.store.saveWorkflowState(workflowId, state as WorkflowState);
    runOwners.set(workflowId, this as HITLWorkflow<unknown, unknown>);

    const runPromise = new Promise<TOutput>((resolve, reject) => {
      this.completionByRun.set(workflowId, { resolve: resolve as (v: unknown) => void, reject });
    });

    try {
      await this.runFromIndex(state, 0);
    } catch {
      /* rejection handled inside runFromIndex / handler catch */
    }

    const latest = await this.store.loadWorkflowState(workflowId);
    const stepName =
      latest?.status === 'completed'
        ? this.steps[this.steps.length - 1]?.name ?? '(completed)'
        : latest?.status === 'paused' && this.steps[latest.currentStepIndex]
          ? this.steps[latest.currentStepIndex]!.name
          : this.steps[0]?.name ?? 'start';

    const st =
      latest?.status === 'paused'
        ? 'paused'
        : latest?.status === 'completed'
          ? 'completed'
          : latest?.status === 'failed' || latest?.status === 'timeout'
            ? latest.status
            : 'running';

    return {
      workflowId,
      currentStep: stepName,
      status: st as WorkflowRun['status'],
      waitForCompletion: () => runPromise,
    };
  }

  async resume(workflowId: string): Promise<WorkflowRun<TOutput>> {
    const state = (await this.store.loadWorkflowState(workflowId)) as WorkflowState<TInput> | null;
    if (!state) {
      throw new Error(`Unknown workflow ${workflowId}`);
    }
    if (state.workflowName !== this.name) {
      throw new Error(`Workflow ${workflowId} is not ${this.name}`);
    }
    runOwners.set(workflowId, this as HITLWorkflow<unknown, unknown>);

    const runPromise = new Promise<TOutput>((resolve, reject) => {
      this.completionByRun.set(workflowId, { resolve: resolve as (v: unknown) => void, reject });
    });

    if (state.status === 'completed' || state.status === 'failed' || state.status === 'timeout') {
      const w = this.completionByRun.get(workflowId);
      if (w) {
        this.completionByRun.delete(workflowId);
        if (state.status === 'completed') w.resolve(state.result);
        else w.reject(new Error(state.error ?? state.status));
      }
    } else if (state.status === 'paused' && state.pendingApproval) {
      const req = await this.store.getPendingApproval(workflowId, state.pendingApproval.stepId);
      if (req) {
        const stepIndex = state.currentStepIndex;
        const stepDef = this.steps[stepIndex];
        if (stepDef?.kind === 'approval') {
          this.scheduleTimeout(state, stepIndex, stepDef.config, req);
        }
      }
    } else {
      void this.continueExecution(workflowId).catch((e) => {
        const w = this.completionByRun.get(workflowId);
        if (w) {
          this.completionByRun.delete(workflowId);
          w.reject(e);
        }
      });
    }

    const s2 = await this.store.loadWorkflowState(workflowId);
    const rs =
      s2?.status === 'paused'
        ? 'paused'
        : s2?.status === 'completed'
          ? 'completed'
          : s2?.status === 'failed' || s2?.status === 'timeout'
            ? s2.status
            : 'running';
    return {
      workflowId,
      currentStep:
        s2?.status === 'completed'
          ? this.steps[this.steps.length - 1]?.name ?? '(completed)'
          : this.steps[s2?.currentStepIndex ?? 0]?.name ?? 'unknown',
      status: rs as WorkflowRun['status'],
      waitForCompletion: () => runPromise,
    };
  }

  private async continueExecution(workflowId: string): Promise<void> {
    const state = (await this.store.loadWorkflowState(workflowId)) as WorkflowState<TInput> | null;
    if (!state) return;
    const idx = state.currentStepIndex;
    const r = await this.runFromIndex(state, idx);
    if (!r.paused) return;
  }

  async submitApproval(
    workflowId: string,
    approval: {
      stepId: string;
      decision: 'approve' | 'reject';
      comment?: string;
      approvedBy: string;
    }
  ): Promise<void> {
    const state = (await this.store.loadWorkflowState(workflowId)) as WorkflowState<TInput> | null;
    if (!state?.pendingApproval || state.pendingApproval.stepId !== approval.stepId) {
      throw new Error('No pending approval for this step');
    }

    this.clearTimer(workflowId);

    const rec = {
      decision: approval.decision,
      approvedBy: approval.approvedBy,
      comment: approval.comment,
      at: new Date().toISOString(),
    };
    const decisions = [...state.pendingApproval.decisions, rec];

    if (approval.decision === 'reject') {
      state.pendingApproval = { ...state.pendingApproval, decisions };
      await this.store.updateApproval(workflowId, approval.stepId, {
        decisions,
        status: 'rejected',
      });
      state.lastApproval = {
        stepId: approval.stepId,
        decision: 'reject',
        comment: approval.comment,
        decidedBy: [approval.approvedBy],
      };
      state.status = 'running';
      state.pendingApproval = undefined;
      const nextIndex = state.currentStepIndex + 1;
      state.currentStepIndex = nextIndex;
      await this.store.saveWorkflowState(workflowId, state as WorkflowState);
      await this.runFromIndex(state, nextIndex);
      return;
    }

    const approveCount = decisions.filter((d) => d.decision === 'approve').length;
    if (approveCount < state.pendingApproval.requiredApprovers) {
      state.pendingApproval = { ...state.pendingApproval, decisions };
      await this.store.updateApproval(workflowId, approval.stepId, { decisions });
      await this.store.saveWorkflowState(workflowId, state as WorkflowState);
      return;
    }

    await this.store.updateApproval(workflowId, approval.stepId, {
      decisions,
      status: 'approved',
    });
    state.lastApproval = {
      stepId: approval.stepId,
      decision: 'approve',
      comment: approval.comment,
      decidedBy: decisions.filter((d) => d.decision === 'approve').map((d) => d.approvedBy),
    };
    state.status = 'running';
    state.pendingApproval = undefined;
    const nextIndex = state.currentStepIndex + 1;
    state.currentStepIndex = nextIndex;
    await this.store.saveWorkflowState(workflowId, state as WorkflowState);
    await this.runFromIndex(state, nextIndex);
  }
}

export function getRunOwner(workflowId: string): HITLWorkflow<unknown, unknown> | undefined {
  return runOwners.get(workflowId);
}

