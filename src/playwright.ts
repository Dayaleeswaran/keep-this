/**
 * Helpers used by generated Playwright tests (`keep-this/tests/*.spec.ts`).
 * Every method throws a readable error when a condition fails or a target
 * cannot be identified, so an "unverified" check never passes silently.
 */
import type { Page } from 'playwright';
import { Session, type Outcome } from './runtime/session.js';
import type { Conditions, ScrollAction, Target, TextValue } from './types.js';

export type { Target, Conditions, ScrollAction, TextValue } from './types.js';

export class KeepThisError extends Error {
  constructor(
    readonly status: 'fail' | 'unverified',
    message: string,
  ) {
    super(message);
    this.name = status === 'fail' ? 'KeepThisFailure' : 'KeepThisUnverified';
  }
}

function check(o: Outcome): void {
  if (o.status === 'pass') return;
  const bad = o.lines.filter((l) => l.status !== 'pass').map((l) => l.text);
  const prefix = o.status === 'fail' ? 'Approved behavior broke' : 'Could not verify approved behavior';
  throw new KeepThisError(o.status, `${prefix}:\n  - ${bad.join('\n  - ')}`);
}

export function keepThis(page: Page, targets: Record<string, Target>) {
  const s = new Session(page, targets);
  return {
    open: async (url: string) => check(await s.open(url)),
    scroll: async (action: ScrollAction, opts: { throughout?: Conditions } = {}) =>
      check(await s.scroll(action, opts.throughout)),
    click: async (target: string, opts: { throughout?: Conditions } = {}) =>
      check(await s.click(target, opts.throughout)),
    fill: async (target: string, value: TextValue, opts: { throughout?: Conditions } = {}) =>
      check(await s.fill(target, value, opts.throughout)),
    select: async (target: string, value: string, opts: { throughout?: Conditions } = {}) =>
      check(await s.select(target, value, opts.throughout)),
    press: async (key: string, opts: { in?: string; throughout?: Conditions } = {}) =>
      check(await s.press(key, opts.in, opts.throughout)),
    navigate: async (to: 'back' | 'forward' | 'reload', opts: { throughout?: Conditions } = {}) =>
      check(await s.navigate(to, opts.throughout)),
    checkpoint: async (conds: Conditions, opts: { timeout?: number } = {}) =>
      check(await s.checkpoint(conds, opts.timeout)),
  };
}
