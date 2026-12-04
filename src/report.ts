import { appendFileSync } from 'node:fs';
import { describeStep } from './describe.js';
import type { RuleResult, Status } from './types.js';

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code: number) => (s: string) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);
const red = c(31), green = c(32), yellow = c(33), dim = c(2), bold = c(1);

const BADGE: Record<Status, string> = {
  pass: green(bold('PASS')),
  fail: red(bold('FAIL')),
  unverified: yellow(bold('UNVERIFIED')),
};
const ICON: Record<Status, string> = { pass: green('✓'), fail: red('✗'), unverified: yellow('?') };

export function formatResult(r: RuleResult): string {
  const out: string[] = [];
  out.push(`${BADGE[r.status]}  ${bold(r.rule.id)}  ${dim(r.rule.name)}`);
  out.push('');
  r.rule.steps.forEach((step, i) => {
    const o = r.steps.find((s) => s.index === i);
    const title = `${i + 1}. ${describeStep(step, r.rule.targets)}`;
    if (!o) {
      out.push(`  ${dim('-')} ${dim(title + ' (not run)')}`);
      return;
    }
    out.push(`  ${ICON[o.status]} ${title}`);
    for (const l of o.lines) {
      if (o.status === 'pass' && l.status === 'pass' && o.lines.length === 1) continue;
      out.push(`      ${ICON[l.status]} ${l.status === 'pass' ? dim(l.text) : l.text}`);
    }
  });
  if (r.error) out.push(`  ${ICON.unverified} Could not run: ${r.error}`);
  if (r.status === 'unverified')
    out.push('', yellow('  Not verified. This is not a pass: the behavior could not be checked.'));
  if (r.tracePath) {
    out.push('', `  Trace saved to ${r.tracePath.replace(/\\/g, '/')}`);
    out.push(dim(`  View it:  npx playwright show-trace ${r.tracePath.replace(/\\/g, '/')}`));
  }
  out.push('');
  return out.join('\n');
}

export function formatSummary(results: RuleResult[]): string {
  const n = (s: Status) => results.filter((r) => r.status === s).length;
  const parts = [green(`${n('pass')} passed`)];
  if (n('fail')) parts.push(red(`${n('fail')} failed`));
  if (n('unverified')) parts.push(yellow(`${n('unverified')} unverified`));
  return `${bold('keep-this')}  ${parts.join(', ')}  ${dim(`(${results.length} rule${results.length === 1 ? '' : 's'})`)}`;
}

/** GitHub Actions: annotations plus a job summary table. */
export function reportGithub(results: RuleResult[]): void {
  for (const r of results) {
    if (r.status === 'pass') continue;
    const bad = r.steps.flatMap((s) => s.lines.filter((l) => l.status !== 'pass').map((l) => `Step ${s.index + 1}: ${l.text}`));
    if (r.error) bad.push(r.error);
    const level = r.status === 'fail' ? 'error' : 'warning';
    const msg = bad.join('%0A').replace(/\r?\n/g, '%0A');
    console.log(`::${level} file=keep-this/rules/${r.rule.id}.yaml,title=keep-this ${r.status}: ${r.rule.name}::${msg}`);
  }
  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryFile) return;
  const icon: Record<Status, string> = { pass: '✅', fail: '❌', unverified: '⚠️' };
  const rows = results.map((r) => {
    const first = r.steps.flatMap((s) => s.lines.filter((l) => l.status !== 'pass').map((l) => `Step ${s.index + 1}: ${l.text}`))[0] ?? r.error ?? '';
    return `| ${icon[r.status]} ${r.status} | \`${r.rule.id}\` | ${r.rule.name} | ${first.replace(/\|/g, '\\|')} |`;
  });
  appendFileSync(
    summaryFile,
    ['## keep-this: approved behaviors', '', '| Result | Rule | Behavior | Detail |', '|---|---|---|---|', ...rows, ''].join('\n'),
  );
}
