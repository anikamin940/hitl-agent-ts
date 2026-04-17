import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import initSqlJs, { type Database } from 'sql.js';
import type { ApprovalRequest, StateStore, WorkflowState } from '../types.js';

/**
 * File-backed SQLite via sql.js (no native addon — works across Node versions).
 */
export class SQLiteStore implements StateStore {
  private db: Database | null = null;
  private readonly ready: Promise<void>;
  private readonly dbPath: string;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    this.ready = this.init();
  }

  private async init(): Promise<void> {
    const require = createRequire(import.meta.url);
    const sqlMain = require.resolve('sql.js');
    const distDir = dirname(sqlMain);
    const SQL = await initSqlJs({
      locateFile: (file: string) => join(distDir, file),
    });
    const dir = dirname(this.dbPath);
    if (dir && dir !== '.') {
      try {
        mkdirSync(dir, { recursive: true });
      } catch {
        /* ignore */
      }
    }
    if (existsSync(this.dbPath)) {
      const file = readFileSync(this.dbPath);
      this.db = new SQL.Database(file);
    } else {
      this.db = new SQL.Database();
    }
    this.db.run(`
      CREATE TABLE IF NOT EXISTS workflow_state (
        workflow_id TEXT PRIMARY KEY,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS approval_request (
        workflow_id TEXT NOT NULL,
        step_id TEXT NOT NULL,
        json TEXT NOT NULL,
        PRIMARY KEY (workflow_id, step_id)
      );
    `);
    this.persist();
  }

  private persist(): void {
    if (!this.db) return;
    const data = this.db.export();
    writeFileSync(this.dbPath, Buffer.from(data));
  }

  private async getDb(): Promise<Database> {
    await this.ready;
    if (!this.db) throw new Error('SQLiteStore not initialized');
    return this.db;
  }

  async saveWorkflowState(workflowId: string, state: WorkflowState): Promise<void> {
    const db = await this.getDb();
    const json = JSON.stringify(state);
    db.run('INSERT OR REPLACE INTO workflow_state (workflow_id, json) VALUES (?, ?)', [
      workflowId,
      json,
    ]);
    this.persist();
  }

  async loadWorkflowState(workflowId: string): Promise<WorkflowState | null> {
    const db = await this.getDb();
    const stmt = db.prepare('SELECT json FROM workflow_state WHERE workflow_id = ?');
    stmt.bind([workflowId]);
    if (!stmt.step()) {
      stmt.free();
      return null;
    }
    const row = stmt.getAsObject() as { json: string };
    stmt.free();
    return JSON.parse(row.json) as WorkflowState;
  }

  async saveApprovalRequest(request: ApprovalRequest): Promise<void> {
    const db = await this.getDb();
    const json = JSON.stringify(request);
    db.run(
      'INSERT OR REPLACE INTO approval_request (workflow_id, step_id, json) VALUES (?, ?, ?)',
      [request.workflowId, request.stepId, json]
    );
    this.persist();
  }

  async getPendingApproval(workflowId: string, stepId: string): Promise<ApprovalRequest | null> {
    const db = await this.getDb();
    const stmt = db.prepare(
      'SELECT json FROM approval_request WHERE workflow_id = ? AND step_id = ?'
    );
    stmt.bind([workflowId, stepId]);
    if (!stmt.step()) {
      stmt.free();
      return null;
    }
    const row = stmt.getAsObject() as { json: string };
    stmt.free();
    const r = JSON.parse(row.json) as ApprovalRequest;
    return r.status === 'pending' ? r : null;
  }

  async updateApproval(
    workflowId: string,
    stepId: string,
    patch: Partial<Pick<ApprovalRequest, 'decisions' | 'status'>>
  ): Promise<void> {
    const db = await this.getDb();
    const stmt = db.prepare(
      'SELECT json FROM approval_request WHERE workflow_id = ? AND step_id = ?'
    );
    stmt.bind([workflowId, stepId]);
    if (!stmt.step()) {
      stmt.free();
      return;
    }
    const row = stmt.getAsObject() as { json: string };
    stmt.free();
    const r = JSON.parse(row.json) as ApprovalRequest;
    if (patch.decisions) r.decisions = patch.decisions;
    if (patch.status) r.status = patch.status;
    db.run('UPDATE approval_request SET json = ? WHERE workflow_id = ? AND step_id = ?', [
      JSON.stringify(r),
      workflowId,
      stepId,
    ]);
    this.persist();
  }

  async listPendingApprovals(): Promise<ApprovalRequest[]> {
    const db = await this.getDb();
    const stmt = db.prepare('SELECT json FROM approval_request');
    const out: ApprovalRequest[] = [];
    while (stmt.step()) {
      const row = stmt.getAsObject() as { json: string };
      const a = JSON.parse(row.json) as ApprovalRequest;
      if (a.status === 'pending') out.push(a);
    }
    stmt.free();
    return out;
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }
}
