#!/usr/bin/env node
import { CONFIG_FILE, ensureServer, loadConfig, saveConfig } from './config.js';
import { describeRule } from './describe.js';
import { DEMOS, startDemoServer, type DemoName } from './demo-server.js';
import { writePlaywrightConfig, writeSpec } from './generate.js';
import { formatResult, formatSummary, reportGithub } from './report.js';
import { loadRules, RULES_DIR } from './rules.js';
import { runRules } from './runner.js';

const HELP = `keep-this — pin the UI behaviors you approve, and check they survive changes.

Usage
  keep-this record [url]          Open a browser with the recording toolbar
  keep-this check [rule-id...]    Replay approved behaviors (all by default)
  keep-this list                  Show saved rules in plain English
  keep-this generate              Regenerate Playwright tests from the rule files
  keep-this init                  Add config, a GitHub Actions workflow and agent notes
  keep-this demo                  Serve the demo site (with its "Break the intro" switch)

Options
  --base-url <url>    Site to test (default: $KEEP_THIS_BASE_URL, then "baseURL" in ${CONFIG_FILE})
  --headed            Show the browser while checking
  --reporter github   Emit GitHub Actions annotations and a job summary
  --trace             Save a trace even for passing rules
  --port <n>          Port for \`demo\` (default 4173)
  --broken[=demos]    Start \`demo\` already broken (intro by default, or e.g. --broken=search)

Exit codes: 0 all passed, 1 a behavior broke, 2 something could not be verified.
`;

function parseArgs(argv: string[]) {
  const positional: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=', 2) as [string, string | undefined];
      if (v !== undefined) flags[k] = v;
      else if (argv[i + 1] && !argv[i + 1]!.startsWith('--') && ['base-url', 'reporter', 'port', 'command'].includes(k))
        flags[k] = argv[++i]!;
      else flags[k] = true;
    } else positional.push(a);
  }
  return { cmd: positional[0], args: positional.slice(1), flags };
}

async function main(): Promise<number> {
  const { cmd, args, flags } = parseArgs(process.argv.slice(2));
  const str = (k: string) => (typeof flags[k] === 'string' ? (flags[k] as string) : undefined);

  switch (cmd) {
    case 'demo': {
      const port = Number(str('port') ?? 4173);
      const which = flags.broken === true ? ['intro'] : (str('broken') ?? '').split(',').filter(Boolean);
      const bad = which.filter((d) => !(DEMOS as readonly string[]).includes(d));
      if (bad.length) {
        console.error(`Unknown demo "${bad.join(', ')}". Demos: ${DEMOS.join(', ')}`);
        return 2;
      }
      await startDemoServer(port, { broken: which as DemoName[] });
      console.log(`Demos running (Ctrl+C to stop):`);
      console.log(`  http://localhost:${port}/        the entrance that plays once`);
      console.log(`  http://localhost:${port}/shop/   the search that survives Back`);
      console.log(`Flip a "Break" switch in the page, then run the checks again.`);
      return new Promise<number>(() => {});
    }

    case 'record': {
      const { record } = await import('./recorder.js');
      const cfg = loadConfig();
      const url = args[0] ?? str('base-url') ?? cfg.baseURL;
      if (!url) {
        console.error(`Give a URL to record, e.g.  keep-this record http://localhost:3000`);
        return 2;
      }
      const origin = new URL(url).origin;
      if (!cfg.baseURL) {
        saveConfig({ ...cfg, baseURL: origin });
        console.log(`Saved baseURL ${origin} to ${CONFIG_FILE}`);
      }
      await record(url, { baseURL: cfg.baseURL ?? origin, config: cfg });
      return 0;
    }

    case 'check': {
      const cfg = loadConfig();
      const baseURL = str('base-url') ?? process.env.KEEP_THIS_BASE_URL ?? cfg.baseURL;
      let rules = (await loadRules()).map((r) => r.rule);
      if (!rules.length) {
        console.log(`No rules in ${RULES_DIR}/ yet. Record one with:  npx keep-this record <url>`);
        return 0;
      }
      if (args.length) {
        const missing = args.filter((id) => !rules.some((r) => r.id === id));
        if (missing.length) {
          console.error(`Unknown rule${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`);
          console.error(`Available: ${rules.map((r) => r.id).join(', ')}`);
          return 2;
        }
        rules = rules.filter((r) => args.includes(r.id));
      }
      const stop = baseURL ? await ensureServer(cfg, baseURL) : async () => {};
      try {
        const results = await runRules(rules, {
          baseURL,
          headed: !!flags.headed,
          traceAlways: !!flags.trace,
          viewport: cfg.viewport,
        });
        console.log('');
        for (const r of results) console.log(formatResult(r));
        console.log(formatSummary(results));
        if (str('reporter') === 'github') reportGithub(results);
        if (results.some((r) => r.status === 'fail')) return 1;
        if (results.some((r) => r.status === 'unverified')) return 2;
        return 0;
      } finally {
        await stop();
      }
    }

    case 'list': {
      const rules = await loadRules();
      if (!rules.length) console.log(`No rules in ${RULES_DIR}/ yet.`);
      for (const { file, rule } of rules) {
        console.log(`${rule.name}  (${rule.id})`);
        describeRule(rule).forEach((l, i) => console.log(i === 0 ? `   ${l}` : `${String(i).padStart(2)}. ${l}`));
        console.log(`   File: ${file.replace(/\\/g, '/')}   Run: npx keep-this check ${rule.id}\n`);
      }
      return 0;
    }

    case 'generate': {
      const cfg = loadConfig();
      const rules = await loadRules();
      for (const { rule } of rules) console.log(`wrote ${(await writeSpec(rule)).replace(/\\/g, '/')}`);
      console.log(`wrote ${(await writePlaywrightConfig(cfg.baseURL)).replace(/\\/g, '/')}`);
      return 0;
    }

    case 'init': {
      const { initProject } = await import('./init.js');
      await initProject({ baseURL: str('base-url'), command: str('command') });
      return 0;
    }

    case undefined:
    case 'help':
    case '--help':
      console.log(HELP);
      return 0;

    default:
      if (flags.help) {
        console.log(HELP);
        return 0;
      }
      console.error(`Unknown command "${cmd}".\n`);
      console.log(HELP);
      return 2;
  }
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(`keep-this: ${(e as Error).message}`);
    process.exit(2);
  },
);
