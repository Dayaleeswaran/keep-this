import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { isCondition } from './conditions.js';
import { describeRule, stepTargets } from './describe.js';
import type { Rule, Step } from './types.js';

export const RULES_DIR = 'keep-this/rules';
export const TESTS_DIR = 'keep-this/tests';
export const RESULTS_DIR = '.keep-this/results';

export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 60) || 'rule'
  );
}

export function validateRule(raw: unknown, source: string): Rule {
  const fail = (msg: string): never => {
    throw new Error(`${source}: ${msg}`);
  };
  if (!raw || typeof raw !== 'object') fail('not a rule object');
  const r = raw as Partial<Rule>;
  if (r.keepThis !== 1) fail('missing "keepThis: 1"');
  if (!r.id || !/^[a-z0-9][a-z0-9-]*$/.test(r.id)) fail('"id" must be lowercase-kebab-case');
  if (!r.name) fail('missing "name"');
  if (!r.url) fail('missing "url"');
  if (!r.targets || typeof r.targets !== 'object') fail('missing "targets"');
  if (!Array.isArray(r.steps) || !r.steps.length) fail('"steps" must be a non-empty list');
  for (const [name, t] of Object.entries(r.targets!)) {
    if (!t || !Array.isArray(t.locators) || !t.locators.length) fail(`target "${name}" needs at least one locator`);
  }
  const KINDS = ['scroll', 'click', 'fill', 'press', 'select', 'navigate', 'checkpoint'];
  r.steps!.forEach((s: Step, i) => {
    const kinds = KINDS.filter((k) => k in s);
    if (kinds.length !== 1) fail(`step ${i + 1} must have exactly one of: ${KINDS.join(', ')}`);
    if ('fill' in s) {
      const v = s.value as unknown;
      const ok = typeof v === 'string' || (!!v && typeof v === 'object' && typeof (v as { env?: unknown }).env === 'string');
      if (!ok) fail(`step ${i + 1}: "value" must be text or { env: NAME }`);
    }
    if ('select' in s && typeof s.value !== 'string') fail(`step ${i + 1}: "value" must be the option value`);
    if ('navigate' in s && !['back', 'forward', 'reload'].includes(s.navigate))
      fail(`step ${i + 1}: "navigate" must be back, forward or reload`);
    if ('press' in s && (typeof s.press !== 'string' || !s.press)) fail(`step ${i + 1}: "press" must be a key name such as Enter`);
    for (const n of stepTargets(s)) if (!r.targets![n]) fail(`step ${i + 1} refers to unknown target "${n}"`);
    for (const c of Object.values(('checkpoint' in s ? s.checkpoint : s.throughout) ?? {}))
      if (!isCondition(c))
        fail(`step ${i + 1}: condition must be visible, hidden, { value: "..." } or { text: "..." }; got ${JSON.stringify(c)}`);
  });
  return r as Rule;
}

export async function loadRule(file: string): Promise<Rule> {
  return validateRule(YAML.parse(await readFile(file, 'utf8')), file);
}

export async function loadRules(dir = RULES_DIR): Promise<{ file: string; rule: Rule }[]> {
  if (!existsSync(dir)) return [];
  const files = (await readdir(dir)).filter((f) => /\.ya?ml$/.test(f)).sort();
  return Promise.all(files.map(async (f) => ({ file: join(dir, f), rule: await loadRule(join(dir, f)) })));
}

export function ruleToYaml(rule: Rule): string {
  const doc = new YAML.Document(rule);
  const header = [
    ` ${rule.name}`,
    '',
    ...describeRule(rule).map((l, i) => ` ${i}. ${l}`.replace(/^ 0\. /, ' ')),
    '',
    ` Check it:  npx keep-this check ${rule.id}`,
    ' Edit the steps below, then run `npx keep-this generate` to refresh the Playwright test.',
  ];
  doc.commentBefore = header.join('\n');
  return doc.toString({ lineWidth: 0 });
}

export async function saveRule(rule: Rule, dir = RULES_DIR): Promise<string> {
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${rule.id}.yaml`);
  await writeFile(file, ruleToYaml(rule));
  return file;
}
