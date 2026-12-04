import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { describeRule } from './describe.js';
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
  const refs = (s: Step): string[] => {
    if ('checkpoint' in s) return Object.keys(s.checkpoint ?? {});
    const names = Object.keys(s.throughout ?? {});
    if ('click' in s) names.push(s.click);
    return names;
  };
  r.steps!.forEach((s, i) => {
    if (!('scroll' in s) && !('click' in s) && !('checkpoint' in s)) fail(`step ${i + 1} must be scroll, click or checkpoint`);
    for (const n of refs(s)) if (!r.targets![n]) fail(`step ${i + 1} refers to unknown target "${n}"`);
    for (const c of Object.values(('checkpoint' in s ? s.checkpoint : s.throughout) ?? {}))
      if (c !== 'visible' && c !== 'hidden') fail(`step ${i + 1}: condition must be "visible" or "hidden", got "${c}"`);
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
