/**
 * The rule format. A rule is one approved behavior: a starting URL, a sequence of
 * steps, and the conditions the owner pinned on named targets.
 *
 * Rules are stored as YAML in `keep-this/rules/<id>.yaml` so they can be reviewed in a PR.
 */

/** One way of finding an element. A target keeps several, strongest first. */
export type LocatorSpec =
  | { by: 'testid'; value: string; attr?: string }
  | { by: 'role'; role: string; name?: string }
  | { by: 'label'; value: string }
  | { by: 'placeholder'; value: string }
  | { by: 'text'; value: string }
  | { by: 'css'; value: string };

export interface Target {
  /** Human description, e.g. "Entrance gate". */
  description: string;
  /** Tried in order; the first that matches exactly one element is used. */
  locators: LocatorSpec[];
  /**
   * If true, an element that is missing from the page counts as hidden.
   * Off by default: a missing element is reported as "could not be identified",
   * because after a redesign "missing" and "renamed" look the same.
   */
  absentMeansHidden?: boolean;
}

/**
 * - `visible` / `hidden`: on screen or not (see runtime/page-helpers.ts for the exact meaning)
 * - `{ value: "lamp" }`: a form field's current value is exactly this
 * - `{ text: "2 items" }`: the element's text is exactly this (whitespace collapsed)
 */
export type Condition = 'visible' | 'hidden' | { value: string } | { text: string };

/** target name -> condition */
export type Conditions = Record<string, Condition>;

export interface ScrollAction {
  deltaY: number;
  deltaX?: number;
  /** Where the pointer sits while scrolling (defaults to viewport centre). */
  at?: { x: number; y: number };
}

/**
 * Text to type. A plain string, or `{ env: NAME }` to read it from an environment
 * variable at run time (used for passwords, so secrets never land in the repo).
 */
export type TextValue = string | { env: string };

export type ActionStep =
  | { scroll: ScrollAction; throughout?: Conditions; note?: string }
  | { click: string; throughout?: Conditions; note?: string }
  /** Replace the contents of a text field. */
  | { fill: string; value: TextValue; throughout?: Conditions; note?: string }
  /** Press a key, in a target element or wherever focus is. */
  | { press: string; in?: string; throughout?: Conditions; note?: string }
  /** Choose an option of a <select> by its value. */
  | { select: string; value: string; throughout?: Conditions; note?: string }
  /** Use the browser's history: the Back or Forward button, or reload. */
  | { navigate: 'back' | 'forward' | 'reload'; throughout?: Conditions; note?: string };

export type CheckpointStep = { checkpoint: Conditions; timeout?: number; note?: string };

export type Step = ActionStep | CheckpointStep;

export interface Rule {
  keepThis: 1;
  id: string;
  name: string;
  description?: string;
  /** Path (or absolute URL) the interaction starts from. */
  url: string;
  viewport?: { width: number; height: number };
  targets: Record<string, Target>;
  steps: Step[];
}

export type Status = 'pass' | 'fail' | 'unverified';

export interface StepOutcome {
  index: number;
  status: Status;
  /** One line per condition / event, already phrased for humans. */
  lines: { status: Status; text: string }[];
}

export interface RuleResult {
  rule: Rule;
  status: Status;
  steps: StepOutcome[];
  tracePath?: string;
  error?: string;
  durationMs: number;
}

export interface Config {
  baseURL?: string;
  /** Optional command that starts the app; used when baseURL is not reachable (e.g. in CI). */
  webServer?: { command: string; url?: string; timeout?: number };
  viewport?: { width: number; height: number };
}
