import { createDeleteUserWorkflow } from './examples/delete-user.js';
import { startWorkflow } from './hitl/runtime.js';
import { MemoryStore } from './hitl/store/memory.js';

/**
 * Minimal demo: start the delete-user workflow (pauses for approval — use CLI or tests to approve).
 */
async function main(): Promise<void> {
  const store = new MemoryStore();
  const db = {
    findUser: async (id: string) => ({ id, name: 'Demo User' }),
    deleteUser: async (_id: string) => {
      /* noop */
    },
  };
  const wf = createDeleteUserWorkflow(store, db);
  const run = await startWorkflow(wf, { input: { userId: 'user-123' }, workflowId: 'delete-request-456' });
  console.log(`Workflow started, waiting for approval at step: ${run.currentStep} (${run.workflowId})`);
  console.log('Use: npm run cli — or call approveStep() from code / tests.');
}

void main();
