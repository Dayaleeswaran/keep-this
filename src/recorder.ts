import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import { DEFAULT_VIEWPORT } from './config.js';
import { describeStep, stepTargets } from './describe.js';
import { writePlaywrightConfig, writeSpec } from './generate.js';
import { formatResult } from './report.js';
import { RULES_DIR, saveRule, slugify } from './rules.js';
import { runRule } from './runner.js';
import { describeLocator, resolveTarget, toLocator } from './runtime/targets.js';
import type { Condition, Config, LocatorSpec, Rule, ScrollAction, Step, Target, TextValue } from './types.js';

const TOOLBAR = fileURLToPath(new URL('../assets/toolbar.js', import.meta.url));

interface Pick {
  marker: string;
  description: string;
  candidates: LocatorSpec[];
}

type Msg =
  | { type: 'state' }
  | { type: 'start' }
  | { type: 'stop' }
  | { type: 'undo' }
  | { type: 'scroll'; scroll: ScrollAction }
  | { type: 'click'; pick: Pick }
  | { type: 'fill'; pick: Pick; value: string; secret?: boolean }
  | { type: 'select'; pick: Pick; value: string }
  | { type: 'press'; key: string; pick: Pick | null }
  | { type: 'loaded'; url: string; navType: string; index?: number | null }
  | { type: 'inspect'; target: string }
  | { type: 'target'; pick: Pick }
  | { type: 'checkpoint'; target: string; cond: Condition }
  | { type: 'pin'; target: string; cond: Condition; when: 'last' | 'next' }
  | { type: 'exists'; name: string }
  | { type: 'save'; name: string; overwrite?: boolean };

const sameLocator = (a: LocatorSpec, b: LocatorSpec) => JSON.stringify(a) === JSON.stringify(b);

export interface RecordOptions {
  baseURL: string;
  config: Config;
  /** For automated tests: run headless and drive the page, then close. */
  headless?: boolean;
  drive?: (page: Page) => Promise<void>;
}

export async function record(url: string, opts: RecordOptions): Promise<void> {
  const viewport = opts.config.viewport ?? DEFAULT_VIEWPORT;
  const browser = await chromium.launch({
    headless: !!opts.headless,
    args: [`--window-size=${viewport.width + 20},${viewport.height + 140}`],
  });
  const context = await browser.newContext({ viewport });

  let recording = false;
  let startUrl = '/';
  let steps: Step[] = [];
  let targets: Record<string, Target> = {};
  let pending: Record<string, Condition> = {};
  let saving = false;
  /** Password values typed while recording: kept in memory for the save-time replay, never written to disk. */
  const secrets = new Map<string, string>();
  /** Pages visited while recording, to tell a Back from a Forward. */
  let trail: string[] = [];
  let pos = -1;
  /** The load the recorder itself triggers when recording starts is not a user step. */
  let startLoadPending = false;
  /** Position in the tab's history at the last page shown (from the Navigation API), if known. */
  let histIndex: number | null = null;

  const toRuleUrl = (href: string): string => {
    const u = new URL(href);
    return u.origin === new URL(opts.baseURL).origin ? u.pathname + u.search + u.hash : u.href;
  };

  const lastActionIndex = () => {
    for (let i = steps.length - 1; i >= 0; i--) if (!('checkpoint' in steps[i]!)) return i;
    return -1;
  };

  const view = () => {
    const li = lastActionIndex();
    const pendingText = Object.keys(pending).length
      ? `Next action: ${Object.entries(pending).map(([k, c]) => `"${targets[k]?.description ?? k}" must stay ${c}`).join(', ')}`
      : null;
    return {
      recording,
      steps: steps.map((s) => describeStep(s, targets).replace(/\.$/, '')),
      targets: Object.entries(targets).map(([key, t]) => ({ key, description: t.description })),
      pending: pendingText,
      lastAction: li >= 0 ? describeStep({ ...steps[li]!, throughout: undefined } as Step, targets).replace(/\.$/, '') : null,
    };
  };

  /** Keep only locators Playwright agrees point at exactly the picked element. */
  async function verifyPick(page: Page, pick: Pick): Promise<LocatorSpec[]> {
    const markerSel = `[data-keep-this-pick="${pick.marker}"]`;
    try {
      const handle = await page.$(markerSel);
      if (!handle) return pick.candidates;
      const good: LocatorSpec[] = [];
      for (const c of pick.candidates) {
        const loc = toLocator(page, c);
        if ((await loc.count()) !== 1) continue;
        if (await loc.evaluate((el, h) => el === h, handle)) good.push(c);
      }
      await handle.evaluate((el) => el.removeAttribute('data-keep-this-pick'));
      // Always keep the structural CSS path as a last resort; it lets the runner watch the element every frame.
      const path = pick.candidates.filter((c) => c.by === 'css').pop();
      if (path && !good.some((g) => sameLocator(g, path))) good.push(path);
      return good.length ? good : pick.candidates;
    } catch {
      return pick.candidates; // the page navigated mid-click; the save-time replay will vet these
    }
  }

  async function addTarget(page: Page, pick: Pick): Promise<string> {
    const locators = await verifyPick(page, pick);
    for (const [key, t] of Object.entries(targets)) if (sameLocator(t.locators[0]!, locators[0]!)) return key;
    const base = slugify(pick.description).replace(/-/g, '_').replace(/^(\d)/, '_$1') || 'element';
    let key = base;
    for (let n = 2; targets[key]; n++) key = `${base}_${n}`;
    targets[key] = { description: pick.description, locators };
    return key;
  }

  function pushAction(step: Step) {
    if (Object.keys(pending).length) (step as { throughout?: Record<string, Condition> }).throughout = pending;
    pending = {};
    steps.push(step);
  }

  async function handle(page: Page, msg: Msg): Promise<unknown> {
    switch (msg.type) {
      case 'state':
        return view();
      case 'start': {
        recording = true;
        steps = [];
        targets = {};
        pending = {};
        trail = [];
        pos = -1;
        histIndex = null;
        startLoadPending = true;
        startUrl = toRuleUrl(page.url());
        const href = page.url();
        setTimeout(async () => {
          await context.clearCookies();
          await page.evaluate(() => {
            try { localStorage.clear(); sessionStorage.clear(); } catch {}
          }).catch(() => {});
          await page.goto(href).catch(() => {});
          console.log(`● Recording from ${startUrl}`);
        }, 0);
        return view();
      }
      case 'stop':
        recording = false;
        return view();
      case 'undo':
        if (Object.keys(pending).length) pending = {};
        else steps.pop();
        return view();
      case 'scroll':
        if (recording) pushAction({ scroll: msg.scroll });
        return view();
      case 'click':
        if (recording) pushAction({ click: await addTarget(page, msg.pick) });
        return view();
      case 'fill': {
        if (!recording) return view();
        const key = await addTarget(page, msg.pick);
        let value: TextValue = msg.value;
        if (msg.secret) {
          const named = msg.pick.candidates.find((c) => c.by === 'label' || (c.by === 'role' && c.name));
          const base = named ? (named.by === 'label' ? named.value : named.by === 'role' ? named.name! : key) : key;
          const env = `KEEP_THIS_${base.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '')}`;
          secrets.set(env, msg.value);
          value = { env };
          console.log(`  password field: the rule will read it from $${env} (not saved to disk)`);
        }
        const last = steps[steps.length - 1];
        // Coming back to the same field without doing anything else just updates the text.
        if (last && 'fill' in last && last.fill === key && !last.throughout && !Object.keys(pending).length) last.value = value;
        else pushAction({ fill: key, value });
        return view();
      }
      case 'select':
        if (recording) pushAction({ select: await addTarget(page, msg.pick), value: msg.value });
        return view();
      case 'press': {
        if (!recording) return view();
        const inKey = msg.pick ? await addTarget(page, msg.pick) : undefined;
        pushAction(inKey ? { press: msg.key, in: inKey } : { press: msg.key });
        return view();
      }
      case 'target': {
        const key = await addTarget(page, msg.pick);
        if (msg.pick.description) targets[key]!.description = msg.pick.description;
        console.log(`  identified ${targets[key]!.description}: ${targets[key]!.locators.map(describeLocator).join(' | ')}`);
        return { key, state: view() };
      }
      case 'checkpoint': {
        const last = steps[steps.length - 1];
        if (last && 'checkpoint' in last) last.checkpoint[msg.target] = msg.cond;
        else steps.push({ checkpoint: { [msg.target]: msg.cond } });
        return view();
      }
      case 'pin': {
        if (msg.when === 'last') {
          const i = lastActionIndex();
          if (i >= 0) {
            const s = steps[i] as Exclude<Step, { checkpoint: unknown }>;
            s.throughout = { ...s.throughout, [msg.target]: msg.cond };
          }
        } else pending[msg.target] = msg.cond;
        return view();
      }
      case 'loaded': {
        if (!recording) return view();
        const idx = typeof msg.index === 'number' ? msg.index : null;
        const prevIdx = histIndex;
        if (idx !== null) histIndex = idx;
        if (startLoadPending) {
          startLoadPending = false;
          trail = [msg.url];
          pos = 0;
          return view();
        }
        if (msg.navType === 'back_forward') {
          // Prefer the browser's own history position; fall back to our trail of visited URLs.
          const forward =
            idx !== null && prevIdx !== null && idx !== prevIdx
              ? idx > prevIdx
              : trail[pos + 1] === msg.url && trail[pos - 1] !== msg.url;
          pos = forward ? pos + 1 : Math.max(0, pos - 1);
          pushAction({ navigate: forward ? 'forward' : 'back' });
        } else if (msg.navType === 'reload') {
          pushAction({ navigate: 'reload' });
        } else if (trail[pos] !== msg.url) {
          trail = trail.slice(0, pos + 1);
          trail.push(msg.url);
          pos = trail.length - 1;
        }
        return view();
      }
      case 'inspect': {
        const t = targets[msg.target];
        if (!t) return { found: false };
        const r = await resolveTarget(page, t);
        if (!r.found) return { found: false };
        return r.handle.evaluate((el) => ({
          found: true,
          value: /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) ? (el as HTMLInputElement).value : null,
          text: (el.textContent ?? '').replace(/\s+/g, ' ').trim(),
        }));
      }
      case 'exists':
        return existsSync(join(RULES_DIR, `${slugify(msg.name)}.yaml`));
      case 'save': {
        if (saving) return { ok: false, message: 'Already saving.' };
        if (!steps.length) return { ok: false, message: 'Nothing recorded yet.' };
        const id = slugify(msg.name);
        if (existsSync(join(RULES_DIR, `${id}.yaml`)) && !msg.overwrite)
          return { ok: false, message: `A rule "${id}" already exists.` };
        // Only keep targets the steps actually use.
        const used = new Set(steps.flatMap(stepTargets));
        const rule: Rule = {
          keepThis: 1,
          id,
          name: msg.name,
          url: startUrl,
          viewport,
          targets: Object.fromEntries(Object.entries(targets).filter(([k]) => used.has(k))),
          steps: structuredClone(steps),
        };
        saving = true;
        console.log(`  replaying "${rule.name}" in a fresh browser…`);
        const envNeeded = rule.steps.flatMap((s) => ('fill' in s && typeof s.value === 'object' ? [s.value.env] : []));
        const envSet: string[] = [];
        for (const env of envNeeded) {
          if (process.env[env] === undefined && secrets.has(env)) {
            process.env[env] = secrets.get(env);
            envSet.push(env);
          }
        }
        try {
          const result = await runRule(rule, { baseURL: opts.baseURL });
          console.log(formatResult(result));
          if (result.status !== 'pass') {
            const why = result.steps
              .flatMap((s) => s.lines.filter((l) => l.status !== 'pass').map((l) => `Step ${s.index + 1}: ${l.text}`))
              .concat(result.error ? [result.error] : []);
            return {
              ok: false,
              message: `Not saved: the replay did not pass.\n\n${why.join('\n')}\n\nAdjust the recording (Undo, re-record) and try again.`,
            };
          }
          const ruleFile = await saveRule(rule);
          const specFile = await writeSpec(rule);
          if (!existsSync('keep-this/playwright.config.ts')) await writePlaywrightConfig(opts.baseURL);
          recording = false;
          steps = [];
          pending = {};
          const files = [ruleFile, specFile].map((f) => f.replace(/\\/g, '/'));
          console.log(`✓ Saved ${files.join(' and ')}`);
          const envNote = envNeeded.length
            ? `\n\nThis rule types a password from ${envNeeded.map((e) => `$${e}`).join(', ')}. Set it before running checks (and as a secret in CI).`
            : '';
          return {
            ok: true,
            message: `Replay passed. Saved:\n${files.join('\n')}\n\nCheck it any time:\nnpx keep-this check ${id}${envNote}`,
            state: view(),
          };
        } finally {
          saving = false;
          for (const env of envSet) delete process.env[env];
        }
      }
    }
  }

  // Handle messages strictly in arrival order: a slow "fill" (which verifies
  // locators) must not let a later "press Enter" overtake it.
  let queue: Promise<unknown> = Promise.resolve();
  await context.exposeBinding('__keepThisRecorder', ({ page }, msg: Msg) => {
    const run = queue.then(() => handle(page, msg));
    queue = run.catch(() => {});
    return run.catch((e) => {
      console.error(`keep-this recorder: ${(e as Error).message}`);
      return { ok: false, message: (e as Error).message };
    });
  });
  await context.addInitScript({ path: TOOLBAR });

  const page = await context.newPage();
  await page.goto(url);
  if (opts.drive) {
    try {
      await opts.drive(page);
    } finally {
      await browser.close().catch(() => {});
    }
    return;
  }
  console.log(`Recording browser open at ${url}`);
  console.log(`Use the keep-this toolbar (bottom-right). Close the browser window when you're done.`);
  await new Promise<void>((resolve) => {
    browser.on('disconnected', () => resolve());
    context.on('close', () => resolve());
    page.on('close', () => resolve());
  });
  await browser.close().catch(() => {});
}
