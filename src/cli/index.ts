import * as readline from 'node:readline';
import { createDeleteUserWorkflow } from '../examples/delete-user.js';
import { approveStep, getPendingApprovals, startWorkflow } from '../hitl/runtime.js';
import { MemoryStore } from '../hitl/store/memory.js';

const store = new MemoryStore();
const db = {
  findUser: async (id: string) => ({ id, name: 'CLI User' }),
  deleteUser: async (_id: string) => {
    console.log('[Workflow] User deleted.');
  },
};
const wf = createDeleteUserWorkflow(store, db);

let lastRun: Awaited<ReturnType<typeof startWorkflow>> | null = null;

function help(): void {
  console.log(`Commands:
  start <userId>           Start delete-user workflow
  approve <wfId> <stepId> <approve|reject> [comment]
  pending
  help
  exit`);
}

async function main(): Promise<void> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log('hitl-agent-ts CLI (simulated approval). Type "help".');
  help();

  const prompt = (): void => {
    rl.question('> ', async (line) => {
      const parts = line.trim().split(/\s+/).filter(Boolean);
      const cmd = parts[0]?.toLowerCase();
      try {
        if (!cmd || cmd === 'exit' || cmd === 'quit') {
          rl.close();
          return;
        }
        if (cmd === 'help') {
          help();
        } else         if (cmd === 'start') {
          const userId = parts[1] ?? 'user-123';
          lastRun = await startWorkflow(wf, { input: { userId } });
          console.log(`[Workflow] Started, ID: ${lastRun.workflowId}`);
          console.log(`[Workflow] Paused at step: ${lastRun.currentStep}`);
        } else if (cmd === 'approve') {
          const wfId = parts[1];
          const stepId = parts[2];
          const decision = parts[3] as 'approve' | 'reject' | undefined;
          const comment = parts.slice(4).join(' ') || undefined;
          if (!wfId || !stepId || (decision !== 'approve' && decision !== 'reject')) {
            console.log('Usage: approve <workflowId> <stepId> approve|reject [comment]');
          } else {
            await approveStep(wfId, {
              stepId,
              decision,
              comment,
              approvedBy: 'cli-user',
            });
            console.log('[Workflow] Approval recorded.');
            if (lastRun && lastRun.workflowId === wfId) {
              const out = await lastRun.waitForCompletion();
              console.log('[Workflow] Completed:', out);
            }
          }
        } else if (cmd === 'pending') {
          const p = await getPendingApprovals(store);
          console.log(JSON.stringify(p, null, 2));
        } else {
          console.log('Unknown command. Try help.');
        }
      } catch (e) {
        console.error(e instanceof Error ? e.message : e);
      }
      prompt();
    });
  };
  prompt();
}

void main();
