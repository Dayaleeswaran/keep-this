import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { DEFAULT_VIEWPORT } from './config.js';
import { RESULTS_DIR } from './rules.js';
import { Session, worst } from './runtime/session.js';
import type { Rule, RuleResult, StepOutcome } from './types.js';

export interface RunOptions {
  baseURL?: string;
  headed?: boolean;
  /** Where traces of failing/unverified runs go. Default .keep-this/results. */
  resultsDir?: string;
  /** Save a trace even when the rule passes. */
  traceAlways?: boolean;
  browser?: Browser;
  viewport?: { width: number; height: number };
}

export async function runRule(rule: Rule, opts: RunOptions = {}): Promise<RuleResult> {
  const started = Date.now();
  const browser = opts.browser ?? (await chromium.launch({ headless: !opts.headed }));
  const context = await browser.newContext({
    baseURL: opts.baseURL,
    viewport: rule.viewport ?? opts.viewport ?? DEFAULT_VIEWPORT,
  });
  await context.tracing.start({ screenshots: true, snapshots: true, title: rule.name });
  const page = await context.newPage();
  const session = new Session(page, rule.targets);
  const steps: StepOutcome[] = [];
  let error: string | undefined;

  try {
    await session.open(rule.url);
    for (let i = 0; i < rule.steps.length; i++) {
      const o = await session.run(rule.steps[i]!);
      steps.push({ index: i, ...o });
      if (o.status !== 'pass') break;
    }
  } catch (e) {
    error = (e as Error).message.split('\n')[0];
  }

  const status = error ? 'unverified' : worst(steps.map((s) => s.status));
  let tracePath: string | undefined;
  const dir = join(opts.resultsDir ?? RESULTS_DIR, rule.id);
  if (status !== 'pass' || opts.traceAlways) {
    await mkdir(dir, { recursive: true });
    tracePath = join(dir, 'trace.zip');
    await context.tracing.stop({ path: tracePath });
  } else {
    await context.tracing.stop();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
  await context.close();
  if (!opts.browser) await browser.close();
  return { rule, status, steps, tracePath, error, durationMs: Date.now() - started };
}

export async function runRules(rules: Rule[], opts: RunOptions = {}): Promise<RuleResult[]> {
  const browser = opts.browser ?? (await chromium.launch({ headless: !opts.headed }));
  const results: RuleResult[] = [];
  try {
    for (const rule of rules) results.push(await runRule(rule, { ...opts, browser }));
  } finally {
    if (!opts.browser) await browser.close();
  }
  return results;
}
