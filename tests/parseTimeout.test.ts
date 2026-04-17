import { describe, expect, it } from 'vitest';
import { parseTimeoutMs } from '../src/hitl/types.js';

describe('parseTimeoutMs', () => {
  it('parses common units', () => {
    expect(parseTimeoutMs('500ms')).toBe(500);
    expect(parseTimeoutMs('2s')).toBe(2000);
    expect(parseTimeoutMs('3m')).toBe(180_000);
    expect(parseTimeoutMs('1h')).toBe(3_600_000);
    expect(parseTimeoutMs('1d')).toBe(86_400_000);
  });

  it('throws on invalid input', () => {
    expect(() => parseTimeoutMs('24x')).toThrow(/Invalid timeout/);
  });
});
