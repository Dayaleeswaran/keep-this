import type { Condition } from './types.js';

/** What the runner can observe about one element. `null` means it is not on the page. */
export interface ElementState {
  visible: boolean;
  /** Form control value, or null for elements without one. */
  value: string | null;
  /** Text content, whitespace-collapsed. */
  text: string;
}

export const normalizeText = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

export function isCondition(c: unknown): c is Condition {
  if (c === 'visible' || c === 'hidden') return true;
  if (!c || typeof c !== 'object') return false;
  const keys = Object.keys(c);
  if (keys.length !== 1) return false;
  const v = (c as Record<string, unknown>)[keys[0]!];
  return (keys[0] === 'value' || keys[0] === 'text') && typeof v === 'string';
}

export function holds(cond: Condition, st: ElementState | null): boolean {
  if (cond === 'visible') return !!st?.visible;
  if (cond === 'hidden') return !st || !st.visible;
  if (!st) return false;
  if ('value' in cond) return st.value === cond.value;
  return normalizeText(st.text) === normalizeText(cond.text);
}

/** "is visible", "has value \"lamp\"", or with mode 'stays': "must stay hidden", "must keep value \"lamp\"". */
export function condPhrase(cond: Condition, mode: 'is' | 'stays' = 'is'): string {
  if (typeof cond === 'string') return mode === 'is' ? `is ${cond}` : `must stay ${cond}`;
  const [kind, v] = 'value' in cond ? ['value', cond.value] : ['text', cond.text];
  return `${mode === 'is' ? 'has' : 'must keep'} ${kind} ${JSON.stringify(v)}`;
}

/** Why a checkpoint condition did not hold, given the last thing seen. */
export function whyNot(cond: Condition, st: ElementState | null): string {
  if (cond === 'visible') return st ? 'was still not visible' : 'was not on the page';
  if (cond === 'hidden') return 'was still visible';
  if (!st) return 'was not on the page';
  if ('value' in cond) return st.value === null ? 'has no value (not a form field)' : `had value ${JSON.stringify(st.value)}, expected ${JSON.stringify(cond.value)}`;
  return `had text ${JSON.stringify(st.text.slice(0, 80))}, expected ${JSON.stringify(cond.text)}`;
}

/** How a "throughout" condition broke. */
export function brokeHow(cond: Condition, seen: string | null): string {
  if (cond === 'hidden') return 'became visible';
  if (cond === 'visible') return 'stopped being visible';
  const kind = 'value' in cond ? 'value' : 'text';
  return seen === null ? `lost its ${kind} (left the page)` : `changed ${kind} to ${JSON.stringify(seen.slice(0, 80))}`;
}
