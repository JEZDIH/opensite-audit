#!/usr/bin/env node
// Dependency-free secret scanner for this repository.
//   node scripts/scan-secrets.mjs            scan files git would commit (or all files outside ignored dirs)
//   node scripts/scan-secrets.mjs --history  also scan every blob in git history
// Exits 1 when a likely secret is found. Lines containing "secret-scan: allow" are ignored.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const PATTERNS = [
  ['Anthropic API key', /sk-ant-[a-z0-9]{2,8}-[A-Za-z0-9_-]{20,}/],
  ['OpenAI-style API key', /\bsk-(?:proj-)?[A-Za-z0-9]{32,}\b/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/],
  ['AWS access key id', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ['Stripe live key', /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}\b/],
  ['npm token', /\bnpm_[A-Za-z0-9]{36}\b/],
  ['Private key block', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/],
  ['JWT', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/],
  ['Credentials in URL', /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@'"]+:[^\s/@'"]{6,}@[a-z0-9.-]+/i],
  [
    'Hard-coded secret assignment',
    /\b(?:api[_-]?key|secret|password|passwd|token|access[_-]?key)\b["']?\s*[:=]\s*["'][A-Za-z0-9+/_-]{16,}["']/i,
  ],
];

const IGNORED_DIRS = new Set(['node_modules', 'dist', '.git', 'coverage', 'test-results', 'playwright-report']);
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|woff2?|ttf|zip|gz|pdf)$/i;
const ALLOW = 'secret-scan: allow';

function scanText(name, text, findings) {
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (line.includes(ALLOW)) return;
    for (const [label, re] of PATTERNS) {
      if (re.test(line)) findings.push(`${name}:${i + 1}: ${label}`);
    }
  });
}

function listFiles(root) {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
    return out.split('\0').filter(Boolean);
  } catch {
    const files = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir)) {
        if (IGNORED_DIRS.has(entry) || entry.startsWith('.tmp')) continue;
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else files.push(relative(root, full));
      }
    };
    walk(root);
    return files;
  }
}

const root = process.cwd();
const findings = [];
let scanned = 0;
for (const file of listFiles(root)) {
  if (BINARY.test(file) || file === 'package-lock.json') continue;
  let text;
  try {
    text = readFileSync(join(root, file), 'utf8');
  } catch {
    continue;
  }
  scanned++;
  scanText(file, text, findings);
}

let blobs = 0;
if (process.argv.includes('--history')) {
  const objects = execFileSync('git', ['rev-list', '--all', '--objects'], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split(' '));
  const seen = new Set();
  for (const [sha, path] of objects) {
    if (!path || seen.has(sha) || BINARY.test(path) || path.endsWith('package-lock.json')) continue;
    seen.add(sha);
    const type = execFileSync('git', ['cat-file', '-t', sha], { cwd: root, encoding: 'utf8' }).trim();
    if (type !== 'blob') continue;
    blobs++;
    scanText(`history:${sha.slice(0, 8)}:${path}`, execFileSync('git', ['cat-file', '-p', sha], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }), findings);
  }
}

if (findings.length) {
  process.stderr.write(`Possible secrets found:\n${findings.map((f) => `  ${f}`).join('\n')}\n`);
  process.exit(1);
}
process.stdout.write(`No secrets found (${scanned} files${blobs ? `, ${blobs} history blobs` : ''} scanned).\n`);
