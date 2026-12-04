# keep-this

**Capture the UI behaviors you approve and turn them into version-controlled browser tests that developers and AI coding agents can run.**

You spend an afternoon getting an interaction right. A week later someone, or some coding agent, "improves" the page and quietly breaks the part you cared about. With `keep-this`, you point at the working site while it still works and say *keep this*. The decision then lives in the repository next to the code, as a readable rule and a runnable Playwright test.

```text
FAIL  entrance-plays-once  The entrance plays once per visit

  ✓ 1. Scroll down 1500px.
  ✓ 2. Checkpoint: "Homepage heading" is visible.
  ✗ 3. Scroll up 1500px; "Entrance gate" must stay hidden throughout.
      ✗ "Entrance gate" became visible during "Scroll up 1500px" for ~448ms (29 frames), first 51ms in at scrollY 100

  Trace saved to .keep-this/results/entrance-plays-once/trace.zip
```

The gate in that example flashed back for half a second and then disappeared again. A final screenshot would look perfect. The visitor still saw the bug, and so does `keep-this`: conditions pinned to an action are checked on **every animation frame** while it runs.

## Try it in two minutes

```bash
git clone https://github.com/Dayaleeswaran/keep-this.git && cd keep-this
npm install && npm run build
npx playwright install chromium   # skip if you already have it

npm run demo                       # serves both demos at http://localhost:4173
```

In another terminal:

```bash
npm run check                      # PASS
```

Now open http://localhost:4173, tick **Break the intro** in the corner, and run `npm run check` again. It fails at step 3 and saves a trace you can open with `npx playwright show-trace`.

**Second demo: a search that survives Back.** Open http://localhost:4173/shop/, search for "lamp", open an item, and press your browser's Back button: the search is still there. Tick **Break the search** and the redesigned page forgets it:

```text
FAIL  search-survives-back  The search survives opening an item and going back

  ✓ 1. Type "lamp" into "Search field".
  ✓ 2. Checkpoint: "Result count" has text "2 items", "Oak reading chair link" is hidden.
  ✓ 3. Click "Brass desk lamp link".
  ✓ 4. Checkpoint: "Item page heading" is visible.
  ✓ 5. Go back.
  ✗ 6. Checkpoint: "Search field" has value "lamp", "Result count" has text "2 items", ...
      ✗ "Search field" had value "", expected "lamp" after 5s
      ✗ "Result count" had text "8 items", expected "2 items" after 5s
      ✓ "Brass desk lamp link" is visible
      ✗ "Oak reading chair link" was still visible after 5s
```

Each demo has its own switch, so breaking one never fails the other's rule.

## Record your own rule

From this repo, `npm link` makes the `keep-this` command available everywhere. Once published, `npm i -D keep-this` in your project does the same.

```bash
npx keep-this record http://localhost:3000
```

A Chromium window opens with a small toolbar in the corner.

1. **Record.** The page reloads with clean storage, so the replay starts from the same place. Use the site normally. Clicks, scrolling, typing, Enter/Escape/Tab, dropdown choices and the browser's Back, Forward and Reload are captured.
2. **Identify element.** Point at anything you'll want to talk about later, *while it's on screen*. ↑/↓ moves to the parent/child element.
3. **Add checkpoint.** "At this moment, this must be visible / hidden / have this value / have this text." Value and text are pre-filled with what the element shows now.
4. **Pin a condition.** "This must *stay* hidden (or visible) during the last/next action." Checked on every frame.
5. **Save rule.** Name the behavior. `keep-this` replays it in a fresh browser and saves it only if it passes:
   - `keep-this/rules/<id>.yaml`: the approved behavior, readable in a pull request
   - `keep-this/tests/<id>.spec.ts`: an ordinary Playwright test

Recording and checking need no AI account.

## Recording vs. deciding

Recording what you did and deciding what must remain true are separate steps. You choose the one outcome you care about. Everything else (copy, colors, layout, the gate artwork) stays free for the next contributor to redesign.

A rule looks like this:

```yaml
# The entrance plays once per visit
#
# Start at /.
# 1. Scroll down 1500px.
# 2. Checkpoint: "Homepage heading" is visible.
# 3. Scroll up 1500px; "Entrance gate" must stay hidden throughout.
keepThis: 1
id: entrance-plays-once
name: The entrance plays once per visit
url: /
targets:
  gate:
    description: Entrance gate
    locators:
      - { by: testid, value: entrance-gate }
      - { by: role, role: region, name: Entrance }
  heading:
    description: Homepage heading
    locators:
      - { by: role, role: heading, name: Welcome in }
      - { by: css, value: main h1 }
steps:
  - scroll: { deltaY: 1500 }
  - checkpoint: { heading: visible }
  - scroll: { deltaY: -1500 }
    throughout: { gate: hidden }
```

### Steps a rule can contain

| Step | Example | What it does |
|---|---|---|
| `scroll` | `scroll: { deltaY: -1500 }` | Scroll with the mouse wheel, in small ticks like a person |
| `click` | `click: unlock` | Click a target |
| `fill` | `fill: name`, `value: Ada` | Replace the text in a field |
| `press` | `press: Enter`, `in: name` | Press a key, in a target or wherever focus is |
| `select` | `select: theme`, `value: dark` | Choose a dropdown option by its value |
| `navigate` | `navigate: back` | The browser's Back or Forward button, or `reload` |
| `checkpoint` | `checkpoint: { greeting: visible }` | Wait (up to 5s) until conditions hold |

Conditions, used by checkpoints and `throughout`:

| Condition | Holds when |
|---|---|
| `visible` | the element is rendered and at least partly on screen |
| `hidden` | it isn't (scrolled away, `display: none`, `opacity: 0`, ...) |
| `{ value: "lamp" }` | a form field's value is exactly this |
| `{ text: "2 items" }` | the element's text is exactly this, ignoring extra whitespace |

Any action can carry `throughout: { target: condition }`, which is checked on every frame while it runs.

**Passwords never land in the repo.** When you type into a password field, the rule stores `value: { env: KEEP_THIS_PASSWORD }` instead of the text. Set that variable locally and as a secret in CI. If it's missing, the check is UNVERIFIED.

## Three verdicts, not two

| Result | Meaning | Exit code |
|---|---|---|
| **PASS** | The approved behavior still holds. | 0 |
| **FAIL** | It broke. The report names the step, what happened, when, and where the trace is. | 1 |
| **UNVERIFIED** | An element the rule refers to could not be identified: renamed, removed, or now matches several things. **This is never a pass.** | 2 |

Each target keeps several locators, strongest first: test id, then accessible role and name, then text, then a CSS path. A locator only counts if it matches **exactly one** element. When none do, `keep-this` says so instead of guessing. The recorder keeps only the locators Playwright confirms point at the element you picked.

If an element is legitimately removed from the page when hidden (common with conditional rendering), set `absentMeansHidden: true` on that target.

## CLI

```text
keep-this record [url]          Open a browser with the recording toolbar
keep-this check [rule-id...]    Replay approved behaviors (all by default)
keep-this list                  Show saved rules in plain English
keep-this generate              Regenerate Playwright tests from the rule files
keep-this init                  Add config, a GitHub Actions workflow and agent notes
keep-this demo                  Serve the demo site
```

Options: `--base-url`, `--headed`, `--trace`, `--reporter github`.

`keep-this.config.json`:

```json
{
  "baseURL": "http://localhost:3000",
  "webServer": { "command": "npm run dev" }
}
```

If `baseURL` is already up, `check` uses it. Otherwise it starts `webServer.command`, waits for it, and stops it afterwards.

The generated tests also run with plain Playwright: `npx playwright test -c keep-this`.

## In CI

`npx keep-this init` writes `.github/workflows/keep-this.yml`. On every pull request it checks the approved behaviors, annotates failures, writes a job summary, and uploads traces. When the team intentionally changes a behavior, the rule changes in the same pull request as the code, where it can be reviewed.

## For coding agents

`keep-this init` also writes `keep-this/README.md`, a short note telling agents that the rules are requirements, how to run them, and what UNVERIFIED means. An agent that takes over a project can recover each design decision from a short rule file and verify its work with one command, without reading the conversation where the decision was made.

## Status and limits

- Chromium only. Recorded actions: clicks, wheel/trackpad scrolling, typing, Enter/Escape/Tab, dropdown choices. Other keys, drag-and-drop and file uploads are not recorded yet.
- "Throughout" conditions cannot be followed across a full page navigation; that is reported as UNVERIFIED.
- Replays use the viewport the rule was recorded at (1280×800 by default).

Roadmap: more conditions (text contains, element count, URL), re-recording a rule in place, and a short clip of both demos for this README.

## Develop

```bash
npm install
npm test     # builds, then runs the end-to-end self-test (runner, recorder, generated tests)
```

MIT licensed.
