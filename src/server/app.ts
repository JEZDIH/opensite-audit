import { timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { z } from 'zod';
import { AiExplainer, aiConfigFromEnv } from '../core/ai/explain.js';
import type { AiConfig } from '../core/ai/explain.js';
import { ruleCatalog } from '../core/checks/index.js';
import { auditConfigSchema } from '../core/config.js';
import { BlockedDestinationError, errorMessage, LimitExceededError, ValidationError } from '../core/errors.js';
import { LOCAL_POLICY, PUBLIC_POLICY } from '../core/net/ssrf.js';
import { CATEGORIES } from '../core/types.js';
import { VERSION } from '../core/version.js';
import { HistoryStore, isAuditId } from '../history/store.js';
import { renderHtmlReport } from '../report/html.js';
import type { ServerEnv } from './env.js';
import { AuditQueue } from './queue.js';
import type { QueueOptions } from './queue.js';

export interface BuildOptions {
  env: ServerEnv;
  /** Overrides for tests. */
  ai?: AiConfig | null;
  run?: QueueOptions['run'];
  logger?: boolean | { level: string };
}

const createAuditBody = z
  .object({
    url: z.string().min(1).max(2048),
    categories: z.array(z.enum(CATEGORIES)).min(1).optional(),
    options: auditConfigSchema.pick({ maxLinks: true, formFactor: true, rules: true }).partial().optional(),
  })
  .strict();

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  url: z.string().max(200).optional(),
});

const explainBody = z.object({ findingId: z.string().min(1).max(200) }).strict();

function tokensMatch(expected: string, provided: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && timingSafeEqual(a, b);
}

function webDir(env: ServerEnv): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [env.OSA_WEB_DIR, join(here, '..', 'web'), join(here, '..', '..', 'dist', 'web')].filter((p): p is string => Boolean(p));
  return candidates.map((p) => resolve(p)).find((p) => existsSync(join(p, 'index.html'))) ?? null;
}

export async function buildServer(options: BuildOptions): Promise<FastifyInstance> {
  const { env } = options;
  const app = Fastify({
    logger: options.logger ?? {
      level: env.OSA_LOG_LEVEL,
      redact: { paths: ['req.headers.authorization', 'req.headers.cookie'], censor: '[redacted]' },
    },
    bodyLimit: 16 * 1024,
    trustProxy: env.OSA_TRUST_PROXY,
    requestTimeout: 30_000,
  });

  const policy = env.OSA_ALLOW_PRIVATE_TARGETS ? LOCAL_POLICY : PUBLIC_POLICY;
  const history = new HistoryStore(env.OSA_DATA_DIR, env.OSA_HISTORY_LIMIT);
  const queue = new AuditQueue({
    concurrency: env.OSA_MAX_CONCURRENT_AUDITS,
    maxQueued: env.OSA_MAX_QUEUE,
    policy,
    lighthouseEnabled: env.OSA_ENABLE_LIGHTHOUSE,
    history,
    logger: app.log as unknown as QueueOptions['logger'],
    ...(options.run ? { run: options.run } : {}),
  });
  const aiConfig = options.ai === undefined ? aiConfigFromEnv() : options.ai;
  const explainer = aiConfig ? new AiExplainer(aiConfig) : null;

  if (!env.OSA_ALLOW_PRIVATE_TARGETS) app.log.info('Private-network targets are blocked (SSRF protection).');
  else app.log.warn('OSA_ALLOW_PRIVATE_TARGETS=true: the server can reach private networks. Never expose it publicly in this mode.');
  if (!env.OSA_API_TOKEN && env.HOST !== '127.0.0.1' && env.HOST !== 'localhost' && env.HOST !== '::1') {
    app.log.warn('The server listens on a non-loopback interface without OSA_API_TOKEN; anyone who can reach it can run audits.');
  }

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: null,
      },
    },
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'no-referrer' },
  });

  await app.register(rateLimit, {
    global: true,
    max: env.OSA_RATE_LIMIT_PER_MINUTE,
    timeWindow: '1 minute',
    allowList: (req) => !req.url.startsWith('/api/'),
  });

  app.setErrorHandler((error: Error & { statusCode?: number; code?: string; validation?: unknown }, request, reply) => {
    if (error instanceof ValidationError) return reply.code(400).send({ error: 'invalid_request', message: error.message });
    if (error instanceof BlockedDestinationError) return reply.code(400).send({ error: 'blocked_destination', message: error.message });
    if (error instanceof LimitExceededError) return reply.code(503).send({ error: 'busy', message: error.message });
    if (error instanceof z.ZodError) {
      return reply.code(400).send({ error: 'invalid_request', message: error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ') });
    }
    if ((error as NodeJS.ErrnoException).code === 'ENOTFOUND' || (error as NodeJS.ErrnoException).code === 'EAI_AGAIN') {
      return reply.code(400).send({ error: 'unresolvable_host', message: 'The host name could not be resolved.' });
    }
    const status = error.statusCode && error.statusCode >= 400 && error.statusCode < 600 ? error.statusCode : 500;
    if (status >= 500) request.log.error({ err: errorMessage(error) }, 'request failed');
    return reply.code(status).send({ error: status === 429 ? 'rate_limited' : 'error', message: status >= 500 ? 'Internal server error' : error.message });
  });

  const requireAuth = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!env.OSA_API_TOKEN) return;
    const header = request.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token || !tokensMatch(env.OSA_API_TOKEN, token)) {
      await reply.code(401).header('www-authenticate', 'Bearer').send({ error: 'unauthorized', message: 'A valid API token is required.' });
    }
  };

  app.get('/api/health', async () => ({ status: 'ok', version: VERSION, queue: queue.stats }));

  app.get('/api/config', async () => ({
    version: VERSION,
    authRequired: Boolean(env.OSA_API_TOKEN),
    ai: { enabled: Boolean(explainer), model: explainer?.model ?? null },
    lighthouse: env.OSA_ENABLE_LIGHTHOUSE,
    allowPrivateTargets: env.OSA_ALLOW_PRIVATE_TARGETS,
    categories: CATEGORIES,
  }));

  app.register(async (api) => {
    api.addHook('onRequest', requireAuth);

    api.get('/api/rules', async () => ({ rules: ruleCatalog() }));

    api.post('/api/audits', { config: { rateLimit: { max: env.OSA_AUDIT_RATE_LIMIT_PER_MINUTE, timeWindow: '1 minute' } } }, async (request, reply) => {
      const body = createAuditBody.parse(request.body);
      const job = await queue.enqueue(body.url, { ...(body.options ?? {}), ...(body.categories ? { categories: body.categories } : {}) });
      return reply.code(202).header('location', `/api/audits/${job.id}`).send(job);
    });

    api.get('/api/audits', async (request) => {
      const query = listQuery.parse(request.query);
      const stored = await history.list(query);
      return { total: stored.total, active: query.offset === 0 ? queue.list() : [], items: stored.items };
    });

    api.get<{ Params: { id: string } }>('/api/audits/:id', async (request, reply) => {
      const { id } = request.params;
      if (!isAuditId(id)) return reply.code(404).send({ error: 'not_found', message: 'Audit not found' });
      const job = queue.get(id);
      if (job && (job.status === 'queued' || job.status === 'running')) return { ...job, result: null };
      const result = await history.get(id);
      if (!result) {
        if (job) return { ...job, result: null };
        return reply.code(404).send({ error: 'not_found', message: 'Audit not found' });
      }
      return {
        id,
        url: result.url,
        status: result.fatalError ? 'failed' : 'completed',
        phase: 'done',
        createdAt: result.startedAt,
        finishedAt: result.finishedAt,
        error: result.fatalError,
        result,
      };
    });

    api.get<{ Params: { id: string }; Querystring: { download?: string } }>('/api/audits/:id/report.html', async (request, reply) => {
      const result = isAuditId(request.params.id) ? await history.get(request.params.id) : null;
      if (!result) return reply.code(404).send({ error: 'not_found', message: 'Audit not found' });
      reply
        .type('text/html; charset=utf-8')
        .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; base-uri 'none'")
        .header('content-disposition', `${request.query.download ? 'attachment' : 'inline'}; filename="opensite-audit-${result.id}.html"`);
      return renderHtmlReport(result);
    });

    api.get<{ Params: { id: string } }>('/api/audits/:id/report.json', async (request, reply) => {
      const result = isAuditId(request.params.id) ? await history.get(request.params.id) : null;
      if (!result) return reply.code(404).send({ error: 'not_found', message: 'Audit not found' });
      reply.header('content-disposition', `attachment; filename="opensite-audit-${result.id}.json"`);
      return result;
    });

    api.delete<{ Params: { id: string } }>('/api/audits/:id', async (request, reply) => {
      const deleted = await history.delete(request.params.id);
      queue.forget(request.params.id);
      if (!deleted) return reply.code(404).send({ error: 'not_found', message: 'Audit not found' });
      return reply.code(204).send();
    });

    api.post<{ Params: { id: string } }>('/api/audits/:id/explain', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
      if (!explainer) return reply.code(501).send({ error: 'ai_disabled', message: 'AI explanations are not configured on this server.' });
      const { findingId } = explainBody.parse(request.body);
      const result = isAuditId(request.params.id) ? await history.get(request.params.id) : null;
      const finding = result?.findings.find((f) => f.id === findingId);
      if (!result || !finding) return reply.code(404).send({ error: 'not_found', message: 'Finding not found' });
      try {
        return { findingId, model: explainer.model, explanation: await explainer.explain(finding, result.url) };
      } catch (error) {
        request.log.warn({ err: errorMessage(error) }, 'AI explanation failed');
        return reply.code(502).send({ error: 'ai_failed', message: 'The AI provider could not produce an explanation. Check the server logs and API key.' });
      }
    });
  });

  const root = webDir(env);
  if (root) {
    await app.register(fastifyStatic, { root, prefix: '/', index: ['index.html'], maxAge: '1h', immutable: false });
    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !request.url.startsWith('/api/')) return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'not_found', message: 'Route not found' });
    });
  } else {
    app.log.warn('Web dashboard build not found (run `npm run build:web`); serving the API only.');
    app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'not_found', message: 'Route not found' }));
  }

  return app;
}
