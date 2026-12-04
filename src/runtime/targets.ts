import type { ElementHandle, Locator, Page } from 'playwright';
import type { LocatorSpec, Target } from '../types.js';

export function toLocator(page: Page, spec: LocatorSpec): Locator {
  switch (spec.by) {
    case 'testid':
      return page.locator(testidCss(spec));
    case 'role':
      return page.getByRole(spec.role as Parameters<Page['getByRole']>[0], {
        ...(spec.name !== undefined ? { name: spec.name, exact: true } : {}),
        includeHidden: true,
      });
    case 'label':
      return page.getByLabel(spec.value, { exact: true });
    case 'placeholder':
      return page.getByPlaceholder(spec.value, { exact: true });
    case 'text':
      return page.getByText(spec.value, { exact: true });
    case 'css':
      return page.locator(spec.value);
  }
}

export function testidCss(spec: { value: string; attr?: string }): string {
  return `[${spec.attr ?? 'data-testid'}=${JSON.stringify(spec.value)}]`;
}

/** CSS that can be re-run inside the page every frame, if this locator has one. */
export function inPageCss(spec: LocatorSpec): string | null {
  if (spec.by === 'testid') return testidCss(spec);
  if (spec.by === 'css') return spec.value;
  if (spec.by === 'placeholder') return `[placeholder=${JSON.stringify(spec.value)}]`;
  return null;
}

export function describeLocator(spec: LocatorSpec): string {
  switch (spec.by) {
    case 'testid':
      return `${spec.attr ?? 'data-testid'}="${spec.value}"`;
    case 'role':
      return spec.name !== undefined ? `role=${spec.role} "${spec.name}"` : `role=${spec.role}`;
    case 'label':
      return `label "${spec.value}"`;
    case 'placeholder':
      return `placeholder "${spec.value}"`;
    case 'text':
      return `text "${spec.value}"`;
    case 'css':
      return `css ${spec.value}`;
  }
}

export type Resolution =
  | { found: true; handle: ElementHandle<Element>; via: LocatorSpec; locator: Locator }
  | { found: false; absent: boolean; reason: string };

/**
 * Find the one element a target refers to. A locator only counts if it matches
 * exactly one element; ambiguity is treated the same as not found, never guessed.
 */
export async function resolveTarget(page: Page, target: Target): Promise<Resolution> {
  const tried: string[] = [];
  let sawAny = false;
  for (const spec of target.locators) {
    let count = 0;
    try {
      count = await toLocator(page, spec).count();
    } catch (e) {
      tried.push(`${describeLocator(spec)} → invalid (${(e as Error).message.split('\n')[0]})`);
      continue;
    }
    if (count === 1) {
      const locator = toLocator(page, spec);
      const handle = (await locator.elementHandle({ timeout: 1000 }).catch(() => null)) as ElementHandle<Element> | null;
      if (handle) return { found: true, handle, via: spec, locator };
    }
    if (count > 0) sawAny = true;
    tried.push(`${describeLocator(spec)} → ${count === 0 ? 'no match' : `${count} matches`}`);
  }
  return { found: false, absent: !sawAny, reason: tried.join('; ') };
}
