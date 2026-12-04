// End-to-end self-test: the demo, the runner's three verdicts, the recorder, and generated tests.
// Run with: npm test
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exec as execCb } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execCb);
import { loadRule, loadRules, record, runRule, startDemoServer } from '../dist/index.js';

// Not 4173, so a demo you're running yourself (npm run demo) doesn't get in the way.
const PORT = 4199;
const baseURL = `http://localhost:${PORT}`;
const repo = process.cwd();
let failures = 0;
const ok = (cond, msg, extra = '') => {
  console.log(`${cond ? '  ✓' : '  ✗'} ${msg}${!cond && extra ? `\n      ${extra}` : ''}`);
  if (!cond) failures++;
};
const setBroken = (broken, demo = 'intro') =>
  fetch(`${baseURL}/__demo/state`, { method: 'POST', body: JSON.stringify({ demo, broken }) });
const firstProblem = (r) => r.steps.flatMap((s) => s.lines).find((l) => l.status !== 'pass')?.text ?? r.error ?? '';

const server = await startDemoServer(PORT);
const resultsDir = await mkdtemp(join(tmpdir(), 'keep-this-results-'));
const opts = { baseURL, resultsDir };

try {
  const rule = await loadRule('keep-this/rules/entrance-plays-once.yaml');

  console.log('\nRunner verdicts');
  let r = await runRule(rule, opts);
  ok(r.status === 'pass', 'working intro passes', firstProblem(r));

  await setBroken(true);
  r = await runRule(rule, opts);
  ok(r.status === 'fail', 'broken intro (450ms flash) fails', r.status);
  ok(/became visible/.test(firstProblem(r)), 'failure names the flash', firstProblem(r));
  ok(r.steps.at(-1)?.index === 2, 'failure is pinned to step 3');
  ok(!!r.tracePath, 'trace saved on failure');
  await setBroken(false);

  r = await runRule({ ...rule, url: '/?broken=1&flash=frame' }, opts);
  ok(r.status === 'fail', 'a single-frame flash is caught', firstProblem(r));

  r = await runRule({ ...rule, url: '/?broken=1&flash=60' }, opts);
  ok(r.status === 'fail', 'a 60ms flash is caught', firstProblem(r));

  const renamed = structuredClone(rule);
  renamed.targets.gate.locators = [{ by: 'testid', value: 'entrance-gate-v2' }, { by: 'role', role: 'region', name: 'Gone' }];
  r = await runRule(renamed, opts);
  ok(r.status === 'unverified', 'a target that cannot be found is UNVERIFIED, not pass', r.status);
  ok(/could not be identified/.test(firstProblem(r)), 'message says "could not be identified"', firstProblem(r));

  const ambiguous = structuredClone(rule);
  ambiguous.targets.heading.locators = [{ by: 'css', value: 'h2' }];
  r = await runRule(ambiguous, opts);
  ok(r.status === 'unverified', 'an ambiguous target is UNVERIFIED', r.status);

  const absent = structuredClone(renamed);
  absent.targets.gate.absentMeansHidden = true;
  absent.targets.gate.locators = [{ by: 'css', value: '#no-such-gate' }];
  r = await runRule(absent, opts);
  ok(r.status === 'pass', 'absentMeansHidden lets a missing element count as hidden', firstProblem(r));

  console.log('\nRecorder (driven headlessly, like a person would)');
  const work = await mkdtemp(join(tmpdir(), 'keep-this-rec-'));
  process.chdir(work);
  try {
    await record(`${baseURL}/`, {
      baseURL,
      config: {},
      headless: true,
      drive: async (page) => {
        const bar = page.locator('keep-this-toolbar');
        const btn = (name) => bar.getByRole('button', { name });
        // Recording starts with a reload; wait for that new page, not the old one.
        const reloaded = page.waitForEvent('load');
        await btn('● Record').click();
        await reloaded;
        await btn('■ Stop').waitFor();

        // Identify the gate while it's on screen: hover a door, ↑ to the gate container.
        await btn('Identify element').click();
        await page.mouse.move(300, 400);
        await page.keyboard.press('ArrowUp');
        await page.mouse.click(300, 400);
        await bar.locator('input[name=description]').fill('Entrance gate');
        await btn('Add').click();
        await bar.getByText('Identified:').waitFor();

        // Scroll through the gate.
        await page.mouse.move(640, 400);
        for (let i = 0; i < 15; i++) { await page.mouse.wheel(0, 100); await page.waitForTimeout(16); }
        await page.waitForTimeout(900);

        // Checkpoint: pick the homepage heading.
        await btn('✓ Add checkpoint').click();
        await bar.locator('select[name=target]').selectOption('__pick');
        const h = await page.locator('main h1').boundingBox();
        await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
        await page.mouse.click(h.x + h.width / 2, h.y + h.height / 2);
        await bar.locator('input[name=description]').fill('Homepage heading');
        await btn('Add').click();
        await bar.locator('form[data-f=checkpoint]').waitFor();
        await btn('Add').click(); // the checkpoint form
        await btn('✓ Add checkpoint').waitFor();

        // Scroll back up, then pin "gate stays hidden" on that scroll.
        await page.mouse.move(640, 400);
        for (let i = 0; i < 15; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(16); }
        await page.waitForTimeout(900);
        await btn('⌖ Pin a condition').click();
        await bar.locator('select[name=target]').selectOption({ label: 'Entrance gate' });
        await btn('Pin').click();

        await btn('Save rule…').click();
        await bar.locator('input[name=name]').fill('The entrance plays once per visit');
        await btn(/Verify & save/).click();
        await bar.getByText(/Replay passed|Not saved/).waitFor({ timeout: 60_000 });
        const msg = await bar.locator('.result').textContent();
        ok(/Replay passed/.test(msg), 'recording replays and saves', msg);
      },
    });
    const saved = await loadRules();
    ok(saved.length === 1, 'one rule file written');
    const rec = saved[0]?.rule;
    if (rec) {
      console.log(rec.steps.map((s) => `      ${JSON.stringify(s)}`).join('\n'));
      ok(rec.steps.some((s) => s.throughout && Object.values(s.throughout).includes('hidden')), 'pinned condition is in the rule');
      ok(rec.targets[Object.keys(rec.targets).find((k) => rec.targets[k].description === 'Entrance gate')]?.locators[0]?.by === 'testid',
        'gate is identified by its test id first');
      r = await runRule(rec, opts);
      ok(r.status === 'pass', 'recorded rule passes on the working intro', firstProblem(r));
      await setBroken(true);
      r = await runRule(rec, opts);
      ok(r.status === 'fail', 'recorded rule fails on the broken intro', r.status);
      await setBroken(false);
    }
  } finally {
    process.chdir(repo);
    await rm(work, { recursive: true, force: true });
  }

  console.log('\nTyping, keys and dropdowns');
  const form = {
    keepThis: 1,
    id: 'form-flow',
    name: 'Form flow',
    url: '/fixtures/form.html',
    targets: {
      name: { description: 'Name', locators: [{ by: 'label', value: 'Name' }] },
      greeting: { description: 'Greeting', locators: [{ by: 'testid', value: 'greeting' }] },
      theme: { description: 'Theme', locators: [{ by: 'label', value: 'Theme' }] },
      badge: { description: 'Dark badge', locators: [{ by: 'testid', value: 'dark-badge' }] },
      pw: { description: 'Password', locators: [{ by: 'label', value: 'Password' }] },
      unlock: { description: 'Unlock', locators: [{ by: 'role', role: 'button', name: 'Unlock' }] },
      unlocked: { description: 'Unlocked note', locators: [{ by: 'testid', value: 'unlocked' }] },
    },
    steps: [
      { fill: 'name', value: 'Ada' },
      { press: 'Enter', in: 'name' },
      { checkpoint: { greeting: 'visible' } },
      { select: 'theme', value: 'dark' },
      { checkpoint: { badge: 'visible' } },
      { fill: 'pw', value: { env: 'KT_SELFTEST_PW' } },
      { click: 'unlock' },
      { checkpoint: { unlocked: 'visible' } },
    ],
  };
  process.env.KT_SELFTEST_PW = 'hunter2';
  r = await runRule(form, opts);
  ok(r.status === 'pass', 'fill, press Enter, select and an env password all replay', firstProblem(r));
  r = await runRule({ ...form, url: '/fixtures/form.html?broken=1' }, opts);
  ok(r.status === 'fail' && r.steps.at(-1)?.index === 2, 'broken Enter handler fails at the greeting checkpoint', firstProblem(r));
  delete process.env.KT_SELFTEST_PW;
  r = await runRule(form, opts);
  ok(r.status === 'unverified' && /KT_SELFTEST_PW/.test(firstProblem(r)), 'a missing password variable is UNVERIFIED', firstProblem(r));

  console.log('\nRecorder: typing, keys and dropdowns');
  const work2 = await mkdtemp(join(tmpdir(), 'keep-this-rec-'));
  process.chdir(work2);
  try {
    await record(`${baseURL}/fixtures/form.html`, {
      baseURL,
      config: {},
      headless: true,
      drive: async (page) => {
        const bar = page.locator('keep-this-toolbar');
        const btn = (name) => bar.getByRole('button', { name });
        const checkpointOn = async (sel, description) => {
          await btn('✓ Add checkpoint').click();
          await bar.locator('select[name=target]').selectOption('__pick');
          const b = await page.locator(sel).boundingBox();
          await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
          await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
          await bar.locator('input[name=description]').fill(description);
          await btn('Add').click();
          await bar.locator('form[data-f=checkpoint]').waitFor();
          await btn('Add').click();
          await btn('✓ Add checkpoint').waitFor();
        };
        // Recording starts with a reload; wait for that new page, not the old one.
        const reloaded = page.waitForEvent('load');
        await btn('● Record').click();
        await reloaded;
        await btn('■ Stop').waitFor();

        await page.locator('#name').click();
        await page.keyboard.type('Ada');
        await page.keyboard.press('Enter');
        await page.locator('[data-testid=greeting]').waitFor();
        await checkpointOn('[data-testid=greeting]', 'Greeting');

        await page.locator('#theme').selectOption('dark');
        await page.locator('#pw').click();
        await page.keyboard.type('hunter2');
        await page.locator('#unlock').click();
        await checkpointOn('[data-testid=unlocked]', 'Unlocked note');

        await btn('Save rule…').click();
        await bar.locator('input[name=name]').fill('Greeting and unlock');
        await btn(/Verify & save/).click();
        await bar.getByText(/Replay passed|Not saved/).waitFor({ timeout: 60_000 });
        const msg = await bar.locator('.result').textContent();
        ok(/Replay passed/.test(msg), 'recorded form flow replays and saves', msg);
      },
    });
    const saved = await loadRules();
    const rec = saved[0]?.rule;
    const kinds = rec ? rec.steps.map((s) => Object.keys(s).find((k) => k !== 'throughout' && k !== 'value' && k !== 'in')) : [];
    console.log(`      steps: ${kinds.join(', ')}`);
    ok(JSON.stringify(kinds) === JSON.stringify(['fill', 'press', 'checkpoint', 'select', 'fill', 'click', 'checkpoint']),
      'steps recorded in order: fill, press, checkpoint, select, fill, click, checkpoint', kinds.join(', '));
    const yaml = saved[0] ? await readFile(saved[0].file, 'utf8') : '';
    ok(!yaml.includes('hunter2') && /env: KEEP_THIS_/.test(yaml), 'password is not written to the rule; an env variable is', yaml.slice(0, 300));
    const pwEnv = rec?.steps.find((s) => s.fill && typeof s.value === 'object')?.value.env;
    if (rec && pwEnv) {
      process.env[pwEnv] = 'hunter2';
      r = await runRule(rec, opts);
      ok(r.status === 'pass', 'recorded form rule passes with the password variable set', firstProblem(r));
      delete process.env[pwEnv];
    }
  } finally {
    process.chdir(repo);
    await rm(work2, { recursive: true, force: true });
  }

  console.log('\nSearch survives Back (value/text conditions, navigate)');
  const search = await loadRule('keep-this/rules/search-survives-back.yaml');
  r = await runRule(search, opts);
  ok(r.status === 'pass', 'search rule passes on the working shop', firstProblem(r));
  await setBroken(true, 'search');
  r = await runRule(search, opts);
  const lines = r.steps.flatMap((s) => s.lines).filter((l) => l.status === 'fail').map((l) => l.text);
  ok(r.status === 'fail' && r.steps.at(-1)?.index === 5, 'broken shop fails at the checkpoint after going back', firstProblem(r));
  ok(lines.some((t) => /had value "", expected "lamp"/.test(t)), 'failure shows the value it found', lines.join(' | '));
  ok(lines.some((t) => /had text "8 items", expected "2 items"/.test(t)), 'failure shows the text it found', lines.join(' | '));
  r = await runRule(rule, opts);
  ok(r.status === 'pass', 'breaking the shop does not affect the entrance rule', firstProblem(r));
  await setBroken(false, 'search');
  r = await runRule({ ...search, steps: [{ navigate: 'back' }] }, opts);
  ok(r.status === 'fail' && /nothing to go back to/.test(firstProblem(r)), 'going back with no history fails clearly', firstProblem(r));

  console.log('\nRecorder: Back/Forward and a value checkpoint');
  const work3 = await mkdtemp(join(tmpdir(), 'keep-this-rec-'));
  process.chdir(work3);
  try {
    await record(`${baseURL}/shop/`, {
      baseURL,
      config: {},
      headless: true,
      drive: async (page) => {
        const bar = page.locator('keep-this-toolbar');
        const btn = (name) => bar.getByRole('button', { name });
        // Recording starts with a reload; wait for that new page, not the old one.
        const reloaded = page.waitForEvent('load');
        await btn('● Record').click();
        await reloaded;
        await btn('■ Stop').waitFor();

        // Like a person watching the toolbar: wait until each step shows up before the next action.
        const steps = (n) => bar.locator('.status', { hasText: `recording · ${n} step${n === 1 ? '' : 's'}` }).waitFor();
        await page.locator('#q').click();
        await page.keyboard.type('lamp');
        await steps(1);
        await page.getByRole('link', { name: 'Brass desk lamp' }).click();
        await page.waitForURL(/item\.html/);
        await steps(2);
        await page.goBack();
        await page.waitForURL(/shop\/\?q=lamp/);
        await steps(3);
        await page.goForward();
        await page.waitForURL(/item\.html/);
        await steps(4);
        await page.goBack();
        await page.waitForURL(/shop\/\?q=lamp/);
        await steps(5);
        await btn('✓ Add checkpoint').waitFor();

        await btn('✓ Add checkpoint').click();
        await bar.locator('select[name=target]').selectOption('__pick');
        const b = await page.locator('#q').boundingBox();
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
        await bar.locator('input[name=description]').fill('Search field');
        await btn('Add').click();
        await bar.locator('form[data-f=checkpoint]').waitFor();
        await bar.locator('select[name=cond]').selectOption('value');
        const expected = bar.locator('input[name=expected]');
        await expected.waitFor();
        await page.waitForFunction(() => document.querySelector('keep-this-toolbar').shadowRoot.querySelector('input[name=expected]')?.value === 'lamp', null, { timeout: 5000 }).catch(() => {});
        ok((await expected.inputValue()) === 'lamp', '"has value" is pre-filled with what the field shows', await expected.inputValue());
        await btn('Add').click();
        await btn('✓ Add checkpoint').waitFor();

        await btn('Save rule…').click();
        await bar.locator('input[name=name]').fill('Search survives back');
        await btn(/Verify & save/).click();
        await bar.getByText(/Replay passed|Not saved/).waitFor({ timeout: 60_000 });
        const msg = await bar.locator('.result').textContent();
        ok(/Replay passed/.test(msg), 'recorded back/forward flow replays and saves', msg);
      },
    });
    const rec = (await loadRules())[0]?.rule;
    const got = rec ? rec.steps.map((s) => ('navigate' in s ? `navigate:${s.navigate}` : Object.keys(s)[0])) : [];
    console.log(`      steps: ${got.join(', ')}`);
    ok(JSON.stringify(got) === JSON.stringify(['fill', 'click', 'navigate:back', 'navigate:forward', 'navigate:back', 'checkpoint']),
      'Back, Forward, Back recorded as such (no spurious reload)', got.join(', '));
    const cp = rec?.steps.at(-1)?.checkpoint;
    ok(cp && Object.values(cp).some((c) => c && c.value === 'lamp'), 'checkpoint stores { value: "lamp" }', JSON.stringify(cp));
  } finally {
    process.chdir(repo);
    await rm(work3, { recursive: true, force: true });
  }

  console.log('\nGenerated Playwright test');
  await exec('node dist/cli.js generate');
  try {
    await exec('npx playwright test -c keep-this --reporter=line', { env: { ...process.env, KEEP_THIS_BASE_URL: baseURL } });
    ok(true, 'generated spec passes on the working intro');
  } catch (e) {
    ok(false, 'generated spec passes on the working intro', String(e.stdout).slice(-800));
  }
  await setBroken(true);
  try {
    await exec('npx playwright test -c keep-this --reporter=line', { env: { ...process.env, KEEP_THIS_BASE_URL: baseURL } });
    ok(false, 'generated spec fails on the broken intro');
  } catch (e) {
    ok(/became visible/.test(String(e.stdout)), 'generated spec fails on the broken intro with the flash message', String(e.stdout).slice(-800));
  }
} finally {
  server.close();
  await rm(resultsDir, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
