import type { Conditions, Rule, Step, Target } from './types.js';

export function targetLabel(targets: Record<string, Target>, name: string): string {
  const t = targets[name];
  return `"${t?.description ?? name}"`;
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
  return 'Checkpoint';
}

function condList(c: Conditions, targets: Record<string, Target>, verb: string): string {
  return Object.entries(c)
    .map(([name, cond]) => `${targetLabel(targets, name)} ${verb} ${cond}`)
    .join(', ');
}

/** One plain-English line per step, used in YAML headers, generated tests and reports. */
export function describeStep(step: Step, targets: Record<string, Target>): string {
  if ('checkpoint' in step) return `Checkpoint: ${condList(step.checkpoint, targets, 'is')}.`;
  let s = actionLabel(step, targets);
  if (step.throughout && Object.keys(step.throughout).length) {
    s += `; ${condList(step.throughout, targets, 'must stay')} throughout`;
  }
  return s + '.';
}

export function describeRule(rule: Rule): string[] {
  return [`Start at ${rule.url}.`, ...rule.steps.map((s) => describeStep(s, rule.targets))];
}
