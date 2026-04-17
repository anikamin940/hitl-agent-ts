/**
 * Example: delete-user workflow with an approval gate (in-memory DB stub).
 */
import { approval } from '../hitl/approval.js';
import { HITLWorkflow } from '../hitl/HITLWorkflow.js';
import type { StateStore } from '../hitl/types.js';

export interface DeleteUserInput {
  userId: string;
}

export interface MockDb {
  findUser(id: string): Promise<{ id: string; name: string } | null>;
  deleteUser(id: string): Promise<void>;
}

export function createDeleteUserWorkflow(store: StateStore, db: MockDb) {
  return new HITLWorkflow<DeleteUserInput, { status: string; reason?: string }>({
    name: 'delete-user',
    store,
  })
    .step('find-user', async (ctx) => {
      const user = await db.findUser((ctx.input as DeleteUserInput).userId);
      return { user };
    })
    .step(
      'request-approval',
      approval({
        title: 'Delete user account?',
        description: (c) => {
          const u = (c.prevStep as { user?: { name?: string } })?.user;
          const id = (c.input as DeleteUserInput).userId;
          return `User ${u?.name ?? '(unknown)'} (ID: ${id}) will be permanently deleted.`;
        },
        requiredApprovers: 1,
        notify: { slack: '#security' },
      })
    )
    .step('execute-delete', async (ctx) => {
      if (ctx.approval?.decision === 'reject') {
        return { status: 'cancelled', reason: ctx.approval.comment };
      }
      await db.deleteUser((ctx.input as DeleteUserInput).userId);
      return { status: 'deleted' };
    });
}
