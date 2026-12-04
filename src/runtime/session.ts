import type { ElementHandle, Locator, Page } from 'playwright';
import { brokeHow, condPhrase, holds, whyNot, type ElementState } from '../conditions.js';
import { actionLabel, targetLabel } from '../describe.js';
import type { Condition, Conditions, ScrollAction, Status, Step, StepOutcome, Target, TextValue } from '../types.js';
import { PAGE_HELPERS } from './page-helpers.js';
import { inPageCss, resolveTarget } from './targets.js';

type Line = StepOutcome['lines'][number];
export type Outcome = Omit<StepOutcome, 'index'>;

export function worst(statuses: Status[]): Status {
  if (statuses.includes('fail')) return 'fail';
  if (statuses.includes('unverified')) return 'unverified';
  return 'pass';
}

const outcome = (lines: Line[]): Outcome => ({ status: worst(lines.map((l) => l.status)), lines });

interface WatchSpec {
  name: string;
  cond: Condition;
  css: string | null;
}

interface WatchResult {
  samples: number;
  durationMs: number;
  specs: {
    name: string;
    cond: Condition;
    badFrames: number;
    badMs: number;
    firstBad: number | null;
    firstBadScrollY: number | null;
    lastBadAt: number | null;
    lost: boolean;
    seen: string | null;
  }[];
}

/**
 * Performs rule steps against a live page. Shared by the CLI runner and by
 * generated Playwright tests, so both judge behavior identically.
 */
export class Session {
  constructor(
    readonly page: Page,
    readonly targets: Record<string, Target>,
  ) {}

  private async ensureHelpers(): Promise<void> {
    await this.page.evaluate(PAGE_HELPERS);
  }

  private label(name: string): string {
    return targetLabel(this.targets, name);
  }

  async open(url: string): Promise<Outcome> {
    await this.page.goto(url, { waitUntil: 'load' });
    return outcome([{ status: 'pass', text: `Opened ${url}` }]);
  }

  async run(step: Step): Promise<Outcome> {
    if ('checkpoint' in step) return this.checkpoint(step.checkpoint, step.timeout);
    if ('scroll' in step) return this.scroll(step.scroll, step.throughout);
    if ('fill' in step) return this.fill(step.fill, step.value, step.throughout);
    if ('press' in step) return this.press(step.press, step.in, step.throughout);
    if ('select' in step) return this.select(step.select, step.value, step.throughout);
    if ('navigate' in step) return this.navigate(step.navigate, step.throughout);
    return this.click(step.click, step.throughout);
  }

  async scroll(action: ScrollAction, throughout?: Conditions): Promise<Outcome> {
    const label = actionLabel({ scroll: action }, this.targets);
    return this.withThroughout(label, throughout, async () => {
      const vp = this.page.viewportSize() ?? { width: 1280, height: 800 };
      const at = action.at ?? { x: Math.round(vp.width / 2), y: Math.round(vp.height / 2) };
      await this.page.mouse.move(at.x, at.y);
      const dy = action.deltaY ?? 0;
      const dx = action.deltaX ?? 0;
      // Feed the wheel in user-sized ticks so scroll-driven code sees intermediate positions.
      const ticks = Math.max(1, Math.ceil(Math.max(Math.abs(dy), Math.abs(dx)) / 100));
      for (let i = 0; i < ticks; i++) {
        await this.page.mouse.wheel(dx / ticks, dy / ticks);
        await this.page.waitForTimeout(16);
      }
      await this.settle();
      return null;
    });
  }

  async click(name: string, throughout?: Conditions): Promise<Outcome> {
    return this.onTarget(name, actionLabel({ click: name }, this.targets), 'click', throughout, (l) =>
      l.click({ timeout: 5000 }),
    );
  }

  async fill(name: string, value: TextValue, throughout?: Conditions): Promise<Outcome> {
    let text: string;
    if (typeof value === 'object') {
      const v = process.env[value.env];
      if (v === undefined) {
        return outcome([
          { status: 'unverified', text: `Environment variable ${value.env} is not set, so ${this.label(name)} could not be filled` },
        ]);
      }
      text = v;
    } else text = value;
    const label = actionLabel({ fill: name, value }, this.targets);
    return this.onTarget(name, label, 'type into', throughout, (l) => l.fill(text, { timeout: 5000 }));
  }

  async select(name: string, value: string, throughout?: Conditions): Promise<Outcome> {
    const label = actionLabel({ select: name, value }, this.targets);
    return this.onTarget(name, label, `choose "${value}" in`, throughout, async (l) => {
      await l.selectOption(value, { timeout: 5000 });
    });
  }

  async press(key: string, inTarget?: string, throughout?: Conditions): Promise<Outcome> {
    const label = actionLabel({ press: key, in: inTarget }, this.targets);
    if (inTarget) return this.onTarget(inTarget, label, `press ${key} in`, throughout, (l) => l.press(key, { timeout: 5000 }));
    return this.withThroughout(label, throughout, async () => {
      try {
        await this.page.keyboard.press(key);
      } catch (e) {
        return { status: 'fail', text: `Could not press ${key}: ${(e as Error).message.split('\n')[0]}` };
      }
      await this.afterAction();
      return null;
    });
  }

  async navigate(to: 'back' | 'forward' | 'reload', throughout?: Conditions): Promise<Outcome> {
    const label = actionLabel({ navigate: to }, this.targets);
    return this.withThroughout(label, throughout, async () => {
      const before = this.page.url();
      try {
        if (to === 'reload') await this.page.reload({ waitUntil: 'load' });
        else {
          const res = to === 'back' ? await this.page.goBack({ waitUntil: 'load' }) : await this.page.goForward({ waitUntil: 'load' });
          // A null response can still mean a same-document (SPA) history move; only fail if nothing changed.
          if (!res && this.page.url() === before) return { status: 'fail', text: `There was nothing to go ${to} to` };
          // Every browser tab starts on about:blank; landing there means we went back past where the rule started.
          if (this.page.url() === 'about:blank')
            return { status: 'fail', text: `There was nothing to go ${to} to (it left the site the rule started on)` };
        }
      } catch (e) {
        return { status: 'fail', text: `Could not go ${to}: ${(e as Error).message.split('\n')[0]}` };
      }
      await this.afterAction();
      return null;
    });
  }

  /** Resolve a target, then act on it while any "throughout" conditions are watched. */
  private async onTarget(
    name: string,
    label: string,
    verb: string,
    throughout: Conditions | undefined,
    act: (l: Locator) => Promise<unknown>,
  ): Promise<Outcome> {
    const target = this.targets[name];
    if (!target) return outcome([{ status: 'unverified', text: `Unknown target "${name}" in rule` }]);
    const r = await resolveTarget(this.page, target);
    if (!r.found) {
      return outcome([
        { status: 'unverified', text: `Target could not be identified: ${this.label(name)} (${r.reason})` },
      ]);
    }
    return this.withThroughout(label, throughout, async () => {
      try {
        await act(r.locator);
      } catch (e) {
        return { status: 'fail', text: `Could not ${verb} ${this.label(name)}: ${(e as Error).message.split('\n')[0]}` };
      }
      await this.afterAction();
      return null;
    });
  }

  private async afterAction(): Promise<void> {
    await this.page.waitForLoadState('domcontentloaded').catch(() => {});
    await this.settle();
  }

  async checkpoint(conds: Conditions, timeout = 5000): Promise<Outcome> {
    const deadline = Date.now() + timeout;
    const state = new Map<string, { identified: boolean; el?: ElementState | null; reason?: string }>();
    const pending = new Set(Object.keys(conds));
    const lines: Line[] = [];
    for (const name of [...pending]) {
      if (!this.targets[name]) {
        lines.push({ status: 'unverified', text: `Unknown target "${name}" in rule` });
        pending.delete(name);
      }
    }
    while (pending.size) {
      await this.ensureHelpers().catch(() => {});
      for (const name of [...pending]) {
        const target = this.targets[name]!;
        const r = await resolveTarget(this.page, target);
        if (r.found) {
          const el = (await r.handle
            .evaluate((el) => (window as any).__keepThis.state(el))
            .catch(() => undefined)) as ElementState | undefined;
          state.set(name, el ? { identified: true, el } : { identified: false, reason: 'left the page' });
          if (el && holds(conds[name]!, el)) pending.delete(name);
        } else if (r.absent && target.absentMeansHidden) {
          state.set(name, { identified: true, el: null });
          if (holds(conds[name]!, null)) pending.delete(name);
        } else {
          state.set(name, { identified: false, reason: r.reason });
        }
      }
      if (!pending.size || Date.now() > deadline) break;
      await this.page.waitForTimeout(100);
    }
    for (const [name, cond] of Object.entries(conds)) {
      if (!this.targets[name]) continue;
      const s = state.get(name)!;
      if (!pending.has(name)) lines.push({ status: 'pass', text: `${this.label(name)} ${condPhrase(cond)}` });
      else if (!s.identified)
        lines.push({ status: 'unverified', text: `Target could not be identified: ${this.label(name)} (${s.reason ?? 'left the page'})` });
      else lines.push({ status: 'fail', text: `${this.label(name)} ${whyNot(cond, s.el ?? null)} after ${timeout / 1000}s` });
    }
    return outcome(lines);
  }

  /** Wait until scrolling (smooth scroll, momentum, scroll-linked JS) has come to rest. */
  private async settle(maxMs = 3000): Promise<void> {
    const start = Date.now();
    let last = '';
    let stableSince = Date.now();
    while (Date.now() - start < maxMs) {
      const pos = await this.page
        .evaluate(() => `${Math.round(scrollX)},${Math.round(scrollY)},${document.documentElement.scrollHeight}`)
        .catch(() => 'nav');
      if (pos !== last) {
        last = pos;
        stableSince = Date.now();
      } else if (Date.now() - stableSince >= 300) return;
      await this.page.waitForTimeout(50);
    }
  }

  /**
   * Run an action while sampling the given conditions on every animation frame.
   * The action may return a line of its own (e.g. a click that failed).
   */
  private async withThroughout(
    label: string,
    throughout: Conditions | undefined,
    action: () => Promise<Line | null>,
  ): Promise<Outcome> {
    const entries = Object.entries(throughout ?? {});
    if (!entries.length) {
      const own = await action();
      return outcome([own ?? { status: 'pass', text: label }]);
    }

    await this.ensureHelpers();
    const lines: Line[] = [];
    const specs: WatchSpec[] = [];
    const els: (ElementHandle<Element> | null)[] = [];

    for (const [name, cond] of entries) {
      const target = this.targets[name];
      if (!target) {
        lines.push({ status: 'unverified', text: `Unknown target "${name}" in rule` });
        continue;
      }
      const r = await resolveTarget(this.page, target);
      if (r.found) {
        // Prefer a selector the page can re-run every frame, so a re-rendered node is still caught.
        let css: string | null = null;
        for (const spec of target.locators) {
          const c = inPageCss(spec);
          if (c && (await r.handle.evaluate((el, sel) => (window as any).__keepThis.selectsOnly(sel, el), c))) {
            css = c;
            break;
          }
        }
        specs.push({ name, cond, css });
        els.push(css ? null : r.handle);
      } else if (r.absent && target.absentMeansHidden) {
        const css = target.locators.map(inPageCss).find((c): c is string => !!c) ?? null;
        if (!css) {
          lines.push({
            status: 'unverified',
            text: `${this.label(name)} is absent and has no testid/css locator to watch for it during the action`,
          });
          continue;
        }
        specs.push({ name, cond, css });
        els.push(null);
      } else {
        lines.push({ status: 'unverified', text: `Target could not be identified: ${this.label(name)} (${r.reason})` });
      }
    }

    const id = `w${Date.now()}${Math.random().toString(36).slice(2, 7)}`;
    if (specs.length) {
      await this.page.evaluate(
        ([id, specs, els]) => (window as any).__keepThis.watch(id, specs, els),
        [id, specs, els] as const,
      );
    }

    const own = await action();
    if (own) lines.push(own);

    if (!specs.length) return outcome(lines.length ? lines : [{ status: 'pass', text: label }]);

    const res = (await this.page
      .evaluate((id) => ((window as any).__keepThis ? (window as any).__keepThis.unwatch(id) : null), id)
      .catch(() => null)) as WatchResult | null;

    if (!res) {
      for (const s of specs)
        lines.push({
          status: 'unverified',
          text: `The page navigated during "${label}", so ${this.label(s.name)} could not be watched throughout it`,
        });
      return outcome(lines);
    }

    for (const s of res.specs) {
      const who = this.label(s.name);
      if (s.badFrames > 0) {
        const what = brokeHow(s.cond, s.seen);
        const dur = s.badMs > 0 ? ` for ~${s.badMs}ms` : '';
        lines.push({
          status: 'fail',
          text: `${who} ${what} during "${label}"${dur} (${s.badFrames} frame${s.badFrames === 1 ? '' : 's'}), first ${s.firstBad}ms in at scrollY ${s.firstBadScrollY}`,
        });
      } else if (s.lost) {
        lines.push({
          status: 'unverified',
          text: `${who} was replaced in the page during "${label}" and could not be followed; give it a data-testid so it can be tracked`,
        });
      } else {
        const kept = typeof s.cond === 'string' ? `stayed ${s.cond}` : condPhrase(s.cond, 'stays').replace('must keep', 'kept');
        lines.push({ status: 'pass', text: `${who} ${kept} throughout "${label}" (${res.samples} frames checked)` });
      }
    }
    return outcome(lines);
  }
}
