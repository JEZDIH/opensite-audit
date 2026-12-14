#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Command, CommanderError, InvalidArgumentError, Option } from 'commander';
import { runAudit } from '../core/audit.js';
import { ruleCatalog } from '../core/checks/index.js';
import { loadConfigFile } from '../core/config.js';
import type { AuditConfig } from '../core/config.js';
import { scanDependencies } from '../core/deps/osv.js';
import { BlockedDestinationError, errorMessage, ValidationError } from '../core/errors.js';
import { createLogger, silentLogger } from '../core/logger.js';
import { LOCAL_POLICY, PUBLIC_POLICY } from '../core/net/ssrf.js';
import { atLeast } from '../core/severity.js';
import { CATEGORIES, SEVERITIES } from '../core/types.js';
import type { AuditResult, Category, Severity } from '../core/types.js';
import { VERSION } from '../core/version.js';
import { AiExplainer, aiConfigFromEnv } from '../core/ai/explain.js';
import { HistoryStore } from '../history/store.js';
import { renderHtmlReport } from '../report/html.js';
import { renderMarkdown } from '../report/markdown.js';
import { renderText } from '../report/text.js';
import { evaluateThresholds } from './thresholds.js';

/** Exit codes, documented in docs/cli.md. */
export const EXIT = { ok: 0, thresholds: 1, usage: 2, auditFailed: 3 } as const;

function parseCategories(value: string): Category[] {
  const list = value.split(',').map((v) => v.trim().toLowerCase()).filter(Boolean);
  for (const item of list) {
    if (!(CATEGORIES as readonly string[]).includes(item)) throw new InvalidArgumentError(`Unknown category "${item}". Use: ${CATEGORIES.join(', ')}`);
  }
  return list as Category[];
}

function parseIntInRange(min: number, max: number) {
  return (value: string) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < min || n > max) throw new InvalidArgumentError(`Expected an integer between ${min} and ${max}`);
    return n;
  };
}

async function writeOutput(path: string, content: string): Promise<string> {
  const full = resolve(path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, content, 'utf8');
  return full;
}

function useColor(opts: { color?: boolean }): boolean {
  return opts.color !== false && Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
}

const program = new Command();
program
  .name('opensite-audit')
  .description('Audit websites for security, performance, SEO and accessibility issues.')
  .version(VERSION)
  .showHelpAfterError();

program
  .command('audit')
  .description('Audit a URL and print a report')
  .argument('<url>', 'page to audit (https:// is assumed when no scheme is given)')
  .option('-c, --categories <list>', `comma-separated categories (${CATEGORIES.join(',')})`, parseCategories)
  .addOption(new Option('-f, --format <format>', 'stdout format').choices(['text', 'json', 'markdown']).default('text'))
  .option('--json <file>', 'also write the JSON report to a file')
  .option('--html <file>', 'also write the HTML report to a file')
  .option('--markdown <file>', 'also write a Markdown summary to a file')
  .option('--config <file>', 'path to a JSON config file (default: ./opensite-audit.config.json if present)')
  .addOption(new Option('--lighthouse <mode>', 'run Lighthouse in headless Chrome').choices(['auto', 'on', 'off']))
  .addOption(new Option('--form-factor <type>', 'Lighthouse device emulation').choices(['mobile', 'desktop']))
  .option('--max-links <n>', 'maximum links to check for broken-link detection', parseIntInRange(0, 1000))
  .option('--timeout <ms>', 'per-request timeout in milliseconds', parseIntInRange(1000, 120000))
  .addOption(new Option('--fail-on <severity>', 'exit with code 1 when a check fails at this severity or higher').choices([...SEVERITIES]))
  .option('--min-score <n>', 'exit with code 1 when the overall score is below this value', parseIntInRange(0, 100))
  .option('--public-only', 'refuse private, loopback and link-local targets (same policy as the server)')
  .option('--no-history', 'do not save the result to local audit history')
  .option('-v, --verbose', 'show fixes and evidence for each issue, and log progress to stderr')
  .option('--no-color', 'disable colored output')
  .action(async (url: string, opts) => {
    const loaded = await loadConfigFile(opts.config);
    const fileConfig: AuditConfig = loaded?.config ?? {};
    const logger = opts.verbose ? createLogger({ level: 'info' }) : silentLogger();
    if (loaded && opts.verbose) process.stderr.write(`Using config ${loaded.path}\n`);
    const result = await runAudit({
      url,
      config: fileConfig,
      options: {
        categories: opts.categories,
        lighthouse: opts.lighthouse,
        formFactor: opts.formFactor,
        maxLinks: opts.maxLinks,
        timeoutMs: opts.timeout,
      },
      policy: opts.publicOnly ? PUBLIC_POLICY : LOCAL_POLICY,
      logger,
      onProgress: opts.verbose ? (e) => process.stderr.write(`… ${e.phase}${e.detail ? ` ${e.detail}` : ''}\n`) : undefined,
    });

    if (opts.history !== false) {
      await new HistoryStore().save(result).catch((error) => process.stderr.write(`Warning: could not save history: ${errorMessage(error)}\n`));
    }
    if (opts.format === 'json') process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    else if (opts.format === 'markdown') process.stdout.write(`${renderMarkdown(result)}\n`);
    else process.stdout.write(`${renderText(result, { color: useColor(opts), verbose: opts.verbose })}\n`);

    const written: string[] = [];
    if (opts.json) written.push(await writeOutput(opts.json, JSON.stringify(result, null, 2)));
    if (opts.html) written.push(await writeOutput(opts.html, renderHtmlReport(result)));
    if (opts.markdown) written.push(await writeOutput(opts.markdown, renderMarkdown(result)));
    for (const path of written) process.stderr.write(`Report written to ${path}\n`);

    if (result.fatalError) {
      process.exitCode = EXIT.auditFailed;
      return;
    }
    const failOn: Severity | undefined = opts.failOn ?? fileConfig.thresholds?.failOn;
    const minScore: number | undefined = opts.minScore ?? fileConfig.thresholds?.minScore;
    const verdict = evaluateThresholds(result, failOn, minScore);
    if (!verdict.passed) {
      process.stderr.write(`Threshold check failed: ${verdict.reasons.join('; ')}\n`);
      process.exitCode = EXIT.thresholds;
    }
  });

program
  .command('history')
  .description('List previous audits saved on this machine')
  .option('-n, --limit <n>', 'number of entries', parseIntInRange(1, 500), 20)
  .option('--url <text>', 'only audits whose URL contains this text')
  .option('--json', 'print JSON')
  .action(async (opts) => {
    const { items, total } = await new HistoryStore().list({ limit: opts.limit, url: opts.url });
    if (opts.json) {
      process.stdout.write(`${JSON.stringify({ total, items }, null, 2)}\n`);
      return;
    }
    if (items.length === 0) {
      process.stdout.write('No audits in history yet. Run `opensite-audit audit <url>` first.\n');
      return;
    }
    for (const item of items) {
      const scores = item.scores.map((s) => `${s.category.slice(0, 4)} ${s.score ?? '—'}`).join('  ');
      process.stdout.write(`${item.id}  ${item.finishedAt?.slice(0, 19).replace('T', ' ') ?? ''}  ${String(item.overallScore ?? '—').padStart(3)}  ${scores}  ${item.url}\n`);
    }
    process.stdout.write(`\nShowing ${items.length} of ${total}. Use \`opensite-audit report <id>\` to view one.\n`);
  });

program
  .command('report')
  .description('Re-render a saved audit from history')
  .argument('<id>', 'audit id (see `opensite-audit history`)')
  .addOption(new Option('-f, --format <format>', 'output format').choices(['text', 'json', 'html', 'markdown']).default('text'))
  .option('-o, --output <file>', 'write to a file instead of stdout')
  .option('--no-color', 'disable colored output')
  .action(async (id: string, opts) => {
    const result = await new HistoryStore().get(id);
    if (!result) throw new ValidationError(`No audit with id "${id}" in history`);
    const content =
      opts.format === 'json' ? JSON.stringify(result, null, 2) :
      opts.format === 'html' ? renderHtmlReport(result) :
      opts.format === 'markdown' ? renderMarkdown(result) :
      renderText(result, { color: !opts.output && useColor(opts), verbose: true });
    if (opts.output) process.stderr.write(`Report written to ${await writeOutput(opts.output, content)}\n`);
    else process.stdout.write(`${content}\n`);
  });

program
  .command('deps')
  .description('Check a local project\'s locked dependencies for known vulnerabilities (OSV.dev)')
  .argument('[path]', 'project directory', '.')
  .option('--json', 'print JSON')
  .addOption(new Option('--fail-on <severity>', 'exit with code 1 when a vulnerability at this severity or higher is found').choices([...SEVERITIES]))
  .action(async (path: string, opts) => {
    const report = await scanDependencies(path);
    if (opts.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    else {
      if (report.lockfiles.length === 0) {
        process.stdout.write('No supported lockfile found (package-lock.json, npm-shrinkwrap.json, requirements.txt, Cargo.lock, go.sum).\n');
      } else {
        process.stdout.write(`Scanned ${report.packageCount} packages from ${report.lockfiles.join(', ')}\n`);
        if (report.vulnerabilities.length === 0) process.stdout.write('No known vulnerabilities found.\n');
        for (const v of report.vulnerabilities) {
          process.stdout.write(`  ${v.severity.toUpperCase().padEnd(8)} ${v.package}@${v.version} (${v.ecosystem}) ${v.id}: ${v.summary}\n`);
          process.stdout.write(`           ${v.fixedVersions.length ? `fixed in ${v.fixedVersions.join(', ')}` : 'no fixed version listed'} · ${v.url}\n`);
        }
      }
      for (const err of report.errors) process.stderr.write(`Warning: ${err}\n`);
    }
    if (opts.failOn && report.vulnerabilities.some((v) => atLeast(v.severity, opts.failOn))) process.exitCode = EXIT.thresholds;
  });

program
  .command('rules')
  .description('List all built-in rules and their ids (for use in config files)')
  .option('--json', 'print JSON')
  .action((opts) => {
    const rules = ruleCatalog();
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(rules, null, 2)}\n`);
      return;
    }
    for (const r of rules) process.stdout.write(`${r.id.padEnd(40)} ${r.severity.padEnd(8)} ${r.title}\n`);
    process.stdout.write(`\n${rules.length} rules.\n`);
  });

program
  .command('init')
  .description('Create an opensite-audit.config.json with the default settings')
  .option('--force', 'overwrite an existing file')
  .action(async (opts) => {
    const path = resolve('opensite-audit.config.json');
    const config = {
      categories: [...CATEGORIES],
      lighthouse: 'auto',
      formFactor: 'mobile',
      maxLinks: 50,
      timeoutMs: 15000,
      rules: { 'security/security-txt': 'off', 'performance/minification': 'low' },
      thresholds: { failOn: 'high', minScore: 70 },
    };
    try {
      await writeFile(path, `${JSON.stringify(config, null, 2)}\n`, { flag: opts.force ? 'w' : 'wx' });
      process.stdout.write(`Created ${path}\n`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new ValidationError(`${path} already exists (use --force to overwrite)`);
      throw error;
    }
  });

program
  .command('explain')
  .description('Explain a finding from a saved audit using Claude (requires OSA_AI_API_KEY or ANTHROPIC_API_KEY)')
  .argument('<auditId>', 'audit id from history')
  .argument('<findingId>', 'finding id, e.g. security/hsts')
  .action(async (auditId: string, findingId: string) => {
    const config = aiConfigFromEnv();
    if (!config) throw new ValidationError('AI explanations are not configured. Set OSA_AI_API_KEY (or ANTHROPIC_API_KEY) to an Anthropic API key.');
    const result = await new HistoryStore().get(auditId);
    if (!result) throw new ValidationError(`No audit with id "${auditId}" in history`);
    const finding = result.findings.find((f) => f.id === findingId);
    if (!finding) throw new ValidationError(`No finding "${findingId}" in audit ${auditId}`);
    process.stdout.write(`${await new AiExplainer(config).explain(finding, result.url)}\n`);
  });

program
  .command('serve')
  .description('Start the API server and web dashboard')
  .option('-p, --port <port>', 'port to listen on', parseIntInRange(1, 65535))
  .option('--host <host>', 'interface to bind (default 127.0.0.1)')
  .action(async (opts) => {
    if (opts.port) process.env.PORT = String(opts.port);
    if (opts.host) process.env.HOST = opts.host;
    const { start } = await import('../server/index.js');
    await start();
  });

// Commander exits with 1 on argument errors; use the documented usage code (2) instead so
// CI pipelines can tell "bad invocation" apart from "thresholds failed".
program.exitOverride();
for (const cmd of program.commands) cmd.exitOverride();

export async function main(argv = process.argv): Promise<void> {
  try {
    await program.parseAsync(argv);
  } catch (error) {
    if (error instanceof CommanderError) {
      // Commander has already printed its message.
      const benign = error.code === 'commander.helpDisplayed' || error.code === 'commander.version' || error.code === 'commander.help';
      process.exitCode = benign ? EXIT.ok : EXIT.usage;
      return;
    }
    const usage = error instanceof ValidationError || error instanceof BlockedDestinationError;
    process.stderr.write(`Error: ${errorMessage(error)}\n`);
    process.exitCode = usage ? EXIT.usage : EXIT.auditFailed;
  }
}

void main();

export type { AuditResult };
