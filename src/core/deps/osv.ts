import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Severity } from '../types.js';
import { mapLimit } from '../checks/shared.js';
import { ValidationError } from '../errors.js';

export type Ecosystem = 'npm' | 'PyPI' | 'crates.io' | 'Go';

export interface PackageRef {
  name: string;
  version: string;
  ecosystem: Ecosystem;
  source: string;
}

export interface DependencyVulnerability {
  id: string;
  aliases: string[];
  package: string;
  version: string;
  ecosystem: Ecosystem;
  summary: string;
  severity: Severity;
  fixedVersions: string[];
  url: string;
}

export interface DependencyReport {
  path: string;
  scannedAt: string;
  lockfiles: string[];
  packageCount: number;
  vulnerabilities: DependencyVulnerability[];
  errors: string[];
}

const OSV_API = 'https://api.osv.dev/v1';

/** Parses npm package-lock.json (lockfileVersion 1, 2 and 3). */
export function parsePackageLock(text: string, source = 'package-lock.json'): PackageRef[] {
  const data = JSON.parse(text) as {
    packages?: Record<string, { version?: string; link?: boolean; name?: string }>;
    dependencies?: Record<string, { version?: string; dependencies?: unknown }>;
  };
  const out = new Map<string, PackageRef>();
  if (data.packages) {
    for (const [path, info] of Object.entries(data.packages)) {
      if (!path || info.link || !info.version) continue;
      const name = info.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
      if (!name || /^(file|link|git|https?):/.test(info.version)) continue;
      out.set(`${name}@${info.version}`, { name, version: info.version, ecosystem: 'npm', source });
    }
  } else if (data.dependencies) {
    const walk = (deps: Record<string, { version?: string; dependencies?: unknown }>) => {
      for (const [name, info] of Object.entries(deps)) {
        if (info.version && !/^(file|link|git|https?):/.test(info.version)) out.set(`${name}@${info.version}`, { name, version: info.version, ecosystem: 'npm', source });
        if (info.dependencies) walk(info.dependencies as Record<string, { version?: string }>);
      }
    };
    walk(data.dependencies);
  }
  return [...out.values()];
}

/** Parses pinned requirements (`name==version`). Unpinned requirements cannot be checked. */
export function parseRequirements(text: string, source = 'requirements.txt'): PackageRef[] {
  const out: PackageRef[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const match = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*==\s*([^\s;,]+)/.exec(line);
    if (match) out.push({ name: match[1]!.toLowerCase(), version: match[2]!, ecosystem: 'PyPI', source });
  }
  return out;
}

export function parseCargoLock(text: string, source = 'Cargo.lock'): PackageRef[] {
  const out: PackageRef[] = [];
  for (const block of text.split('[[package]]').slice(1)) {
    const name = /^name\s*=\s*"([^"]+)"/m.exec(block)?.[1];
    const version = /^version\s*=\s*"([^"]+)"/m.exec(block)?.[1];
    const fromRegistry = /^source\s*=\s*"registry\+/m.test(block);
    if (name && version && fromRegistry) out.push({ name, version, ecosystem: 'crates.io', source });
  }
  return out;
}

export function parseGoSum(text: string, source = 'go.sum'): PackageRef[] {
  const out = new Map<string, PackageRef>();
  for (const line of text.split(/\r?\n/)) {
    const [name, rawVersion] = line.trim().split(/\s+/);
    if (!name || !rawVersion) continue;
    const version = rawVersion.replace(/\/go\.mod$/, '').replace(/^v/, '');
    out.set(`${name}@${version}`, { name, version, ecosystem: 'Go', source });
  }
  return [...out.values()];
}

const LOCKFILES: { file: string; parse: (text: string, source: string) => PackageRef[] }[] = [
  { file: 'package-lock.json', parse: parsePackageLock },
  { file: 'npm-shrinkwrap.json', parse: parsePackageLock },
  { file: 'requirements.txt', parse: parseRequirements },
  { file: 'Cargo.lock', parse: parseCargoLock },
  { file: 'go.sum', parse: parseGoSum },
];

interface OsvVuln {
  id: string;
  summary?: string;
  details?: string;
  aliases?: string[];
  severity?: { type: string; score: string }[];
  database_specific?: { severity?: string };
  affected?: { package?: { name?: string; ecosystem?: string }; ranges?: { events?: Record<string, string>[] }[]; ecosystem_specific?: { severity?: string } }[];
}

function mapSeverity(vuln: OsvVuln): Severity {
  const label = (vuln.database_specific?.severity ?? vuln.affected?.[0]?.ecosystem_specific?.severity ?? '').toUpperCase();
  if (label === 'CRITICAL') return 'critical';
  if (label === 'HIGH') return 'high';
  if (label === 'MODERATE' || label === 'MEDIUM') return 'medium';
  if (label === 'LOW') return 'low';
  // Fall back to a coarse reading of a CVSS v3 vector's impact metrics.
  const vector = vuln.severity?.find((s) => s.type.startsWith('CVSS'))?.score ?? '';
  if (/C:H\/I:H|I:H\/A:H/.test(vector)) return 'high';
  if (/[CIA]:H/.test(vector)) return 'medium';
  if (vector) return 'low';
  return 'medium';
}

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/**
 * Finds known vulnerabilities in a local project's locked dependencies using the free
 * OSV.dev database. Only package names and versions are sent; no source code leaves the machine.
 */
export async function scanDependencies(projectPath: string, fetchImpl: FetchLike = fetch as unknown as FetchLike): Promise<DependencyReport> {
  const root = resolve(projectPath);
  const info = await stat(root).catch(() => null);
  if (!info?.isDirectory()) throw new ValidationError(`${root} is not a directory`);
  const report: DependencyReport = { path: root, scannedAt: new Date().toISOString(), lockfiles: [], packageCount: 0, vulnerabilities: [], errors: [] };
  const packages: PackageRef[] = [];
  for (const { file, parse } of LOCKFILES) {
    const full = join(root, file);
    let text: string;
    try {
      text = await readFile(full, 'utf8');
    } catch {
      continue;
    }
    try {
      packages.push(...parse(text, file));
      report.lockfiles.push(file);
    } catch (error) {
      report.errors.push(`Could not parse ${file}: ${(error as Error).message}`);
    }
  }
  report.packageCount = packages.length;
  if (packages.length === 0) return report;

  const hits: { pkg: PackageRef; ids: string[] }[] = [];
  for (let i = 0; i < packages.length; i += 500) {
    const chunk = packages.slice(i, i + 500);
    const res = await fetchImpl(`${OSV_API}/querybatch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queries: chunk.map((p) => ({ package: { name: p.name, ecosystem: p.ecosystem }, version: p.version })) }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`OSV query failed with HTTP ${res.status}`);
    const body = (await res.json()) as { results: { vulns?: { id: string }[] }[] };
    body.results.forEach((r, idx) => {
      if (r.vulns?.length) hits.push({ pkg: chunk[idx]!, ids: r.vulns.map((v) => v.id) });
    });
  }

  const ids = [...new Set(hits.flatMap((h) => h.ids))].slice(0, 300);
  const details = new Map<string, OsvVuln>();
  await mapLimit(ids, 8, async (id) => {
    try {
      const res = await fetchImpl(`${OSV_API}/vulns/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(20_000) });
      if (res.ok) details.set(id, (await res.json()) as OsvVuln);
    } catch (error) {
      report.errors.push(`Could not load details for ${id}: ${(error as Error).message}`);
    }
  });

  for (const { pkg, ids: vulnIds } of hits) {
    for (const id of vulnIds) {
      const vuln = details.get(id) ?? { id };
      const affected = vuln.affected?.filter((a) => a.package?.name?.toLowerCase() === pkg.name.toLowerCase()) ?? [];
      const fixed = [...new Set(affected.flatMap((a) => a.ranges ?? []).flatMap((r) => r.events ?? []).map((e) => e.fixed).filter((v): v is string => Boolean(v)))];
      report.vulnerabilities.push({
        id,
        aliases: vuln.aliases ?? [],
        package: pkg.name,
        version: pkg.version,
        ecosystem: pkg.ecosystem,
        summary: vuln.summary ?? vuln.details?.split('\n')[0]?.slice(0, 200) ?? 'No summary available',
        severity: mapSeverity(vuln),
        fixedVersions: fixed,
        url: `https://osv.dev/vulnerability/${encodeURIComponent(id)}`,
      });
    }
  }
  return report;
}
