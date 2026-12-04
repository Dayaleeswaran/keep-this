import { condPhrase } from './conditions.js';
import type { Conditions, Rule, Step, Target, TextValue } from './types.js';

export function targetLabel(targets: Record<string, Target>, name: string): string {
  const t = targets[name];
  return `"${t?.description ?? name}"`;
}

export function textLabel(v: TextValue): string {
  if (typeof v === 'object') return `$${v.env}`;
  return JSON.stringify(v.length > 40 ? v.slice(0, 37) + '...' : v);
}

/** Target names a step refers to. */
export function stepTargets(step: Step): string[] {
  if ('checkpoint' in step) return Object.keys(step.checkpoint ?? {});
  const names = Object.keys(step.throughout ?? {});
  if ('click' in step) names.push(step.click);
  if ('fill' in step) names.push(step.fill);
  if ('select' in step) names.push(step.select);
  if ('press' in step && step.in) names.push(step.in);
  return names;
}

export function actionLabel(step: Step, targets: Record<string, Target>): string {
  if ('scroll' in step) {
    const { deltaY, deltaX } = step.scroll;
    const parts: string[] = [];
    if (deltaY) parts.push(`${deltaY > 0 ? 'down' : 'up'} ${Math.abs(deltaY)}px`);
    if (deltaX) parts.push(`${deltaX > 0 ? 'right' : 'left'} ${Math.abs(deltaX)}px`);
    return `Scroll ${parts.join(' and ') || '0px'}`;
  }
  if ('click' in step) return `Click ${targetLabel(targets, step.click)}`;
  if ('fill' in step) return `Type ${textLabel(step.value)} into ${targetLabel(targets, step.fill)}`;
  if ('press' in step) return `Press ${step.press}${step.in ? ` in ${targetLabel(targets, step.in)}` : ''}`;
  if ('select' in step) return `Choose ${JSON.stringify(step.value)} in ${targetLabel(targets, step.select)}`;
  if ('navigate' in step) return step.navigate === 'reload' ? 'Reload the page' : `Go ${step.navigate}`;
  return 'Checkpoint';
}

function condList(c: Conditions, targets: Record<string, Target>, mode: 'is' | 'stays'): string {
  return Object.entries(c)
    .map(([name, cond]) => `${targetLabel(targets, name)} ${condPhrase(cond, mode)}`)
    .join(', ');
}

/** One plain-English line per step, used in YAML headers, generated tests and reports. */
export function describeStep(step: Step, targets: Record<string, Target>): string {
  if ('checkpoint' in step) return `Checkpoint: ${condList(step.checkpoint, targets, 'is')}.`;
  let s = actionLabel(step, targets);
  if (step.throughout && Object.keys(step.throughout).length) {
    s += `; ${condList(step.throughout, targets, 'stays')} throughout`;
  }
  return s + '.';
}

export function describeRule(rule: Rule): string[] {
  return [`Start at ${rule.url}.`, ...rule.steps.map((s) => describeStep(s, rule.targets))];
}
