import pg from 'pg';
import type { ApprovalRequest, StateStore, WorkflowState } from '../types.js';

const { Pool } = pg;

export class PostgresStore implements StateStore {
  private pool: pg.Pool;
  private readonly ready: Promise<void>;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString });
    this.ready = this.ensureTables();
  }

  private async ensureTables(): Promise<void> {
    const c = await this.pool.connect();
    try {
      await c.query(`
        CREATE TABLE IF NOT EXISTS hitl_workflow_state (
          workflow_id TEXT PRIMARY KEY,
          json JSONB NOT NULL
        );
        CREATE TABLE IF NOT EXISTS hitl_approval_request (
          workflow_id TEXT NOT NULL,
          step_id TEXT NOT NULL,
          json JSONB NOT NULL,
          PRIMARY KEY (workflow_id, step_id)
        );
      `);
    } finally {
      c.release();
    }
  }

  async saveWorkflowState(workflowId: string, state: WorkflowState): Promise<void> {
    await this.ready;
    await this.pool.query(
      `INSERT INTO hitl_workflow_state (workflow_id, json)
       VALUES ($1, $2::jsonb)
       ON CONFLICT (workflow_id) DO UPDATE SET json = EXCLUDED.json`,
      [workflowId, JSON.stringify(state)]
    );
  }

  async loadWorkflowState(workflowId: string): Promise<WorkflowState | null> {
    await this.ready;
    const { rows } = await this.pool.query('SELECT json FROM hitl_workflow_state WHERE workflow_id = $1', [
      workflowId,
    ]);
    if (!rows[0]) return null;
    return rows[0].json as WorkflowState;
  }

  async saveApprovalRequest(request: ApprovalRequest): Promise<void> {
    await this.ready;
    await this.pool.query(
      `INSERT INTO hitl_approval_request (workflow_id, step_id, json)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (workflow_id, step_id) DO UPDATE SET json = EXCLUDED.json`,
      [request.workflowId, request.stepId, JSON.stringify(request)]
    );
  }

  async getPendingApproval(workflowId: string, stepId: string): Promise<ApprovalRequest | null> {
    await this.ready;
    const { rows } = await this.pool.query(
      'SELECT json FROM hitl_approval_request WHERE workflow_id = $1 AND step_id = $2',
      [workflowId, stepId]
    );
    if (!rows[0]) return null;
    const r = rows[0].json as ApprovalRequest;
    return r.status === 'pending' ? r : null;
  }

  async updateApproval(
    workflowId: string,
    stepId: string,
    patch: Partial<Pick<ApprovalRequest, 'decisions' | 'status'>>
  ): Promise<void> {
    await this.ready;
    const { rows } = await this.pool.query(
      'SELECT json FROM hitl_approval_request WHERE workflow_id = $1 AND step_id = $2',
      [workflowId, stepId]
    );
    if (!rows[0]) return;
    const r = rows[0].json as ApprovalRequest;
    if (patch.decisions) r.decisions = patch.decisions;
    if (patch.status) r.status = patch.status;
    await this.pool.query(
      'UPDATE hitl_approval_request SET json = $3::jsonb WHERE workflow_id = $1 AND step_id = $2',
      [workflowId, stepId, JSON.stringify(r)]
    );
  }

  async listPendingApprovals(): Promise<ApprovalRequest[]> {
    await this.ready;
    const { rows } = await this.pool.query('SELECT json FROM hitl_approval_request');
    return (rows as { json: ApprovalRequest }[])
      .map((x) => x.json)
      .filter((a) => a.status === 'pending');
  }

  async end(): Promise<void> {
    await this.ready;
    await this.pool.end();
  }
}
