import type { ApprovalStepConfig } from './types.js';

export const APPROVAL_MARKER = Symbol.for('hitl.approval');

export interface ApprovalMarker {
  readonly [APPROVAL_MARKER]: true;
  readonly config: ApprovalStepConfig;
}

export function approval(config: ApprovalStepConfig): ApprovalMarker {
  return { [APPROVAL_MARKER]: true, config };
}

export function isApprovalMarker(x: unknown): x is ApprovalMarker {
  return (
    typeof x === 'object' &&
    x !== null &&
    APPROVAL_MARKER in x &&
    (x as ApprovalMarker)[APPROVAL_MARKER] === true
  );
}
