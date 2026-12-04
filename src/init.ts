import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { CONFIG_FILE, loadConfig, saveConfig } from './config.js';
import { RULES_DIR } from './rules.js';

async function writeIfMissing(file: string, content: string): Promise<void> {
  if (existsSync(file)) {
    console.log(`kept   ${file} (already exists)`);
    return;
  }
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
  console.log(`wrote  ${file}`);
}

export const WORKFLOW = `name: keep-this

on:
  pull_request:
  push:
    branches: [main]

jobs:
  approved-behaviors:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npx playwright install --with-deps chromium
      - name: Check approved behaviors
        run: npx keep-this check --reporter github
      - name: Upload traces
        if: failure()
        uses: actions/upload-artifact@v4
        with:
          name: keep-this-traces
          path: .keep-this/results
`;

export const AGENT_NOTES = `# Approved behaviors

Each file in \`rules/\` is a behavior the project owner recorded in the browser and
approved. Treat them as requirements: you may redesign anything around them, but
these outcomes must keep holding.

- Read a rule in plain English: \`npx keep-this list\`
- Check all of them: \`npx keep-this check\`
- Check one: \`npx keep-this check <rule-id>\`

Results:
- **PASS**: the behavior still holds.
- **FAIL**: your change broke it. The output names the step and a trace in \`.keep-this/results/\`.
- **UNVERIFIED**: an element the rule refers to could not be identified (renamed, removed,
  or now ambiguous). This is not a pass. Restore the element or its test id, or ask the
  owner to re-record the rule.

Do not edit or delete a rule to make a check pass unless the owner asked for that
behavior to change. If they did, change the rule in the same pull request.
`;

export async function initProject(opts: { baseURL?: string; command?: string }): Promise<void> {
  const cfg = loadConfig();
  if (opts.baseURL) cfg.baseURL = opts.baseURL;
  if (opts.command) cfg.webServer = { ...cfg.webServer, command: opts.command };
  if (!cfg.baseURL) cfg.baseURL = 'http://localhost:3000';
  saveConfig(cfg);
  console.log(`wrote  ${CONFIG_FILE}`);
  await mkdir(RULES_DIR, { recursive: true });
  await writeIfMissing('keep-this/README.md', AGENT_NOTES);
  await writeIfMissing('.github/workflows/keep-this.yml', WORKFLOW);
  if (!cfg.webServer?.command)
    console.log(`\nTip: add "webServer": { "command": "npm run dev" } to ${CONFIG_FILE} so CI can start your app.`);
  console.log(`\nNext: npx keep-this record ${cfg.baseURL}`);
}
