import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { Actor, log } from 'apify';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { fetchAppStoreReviews, lookupAppById, searchAppStoreAso } from './itunes.js';
import { createAppStoreMcpServer } from './mcpServer.js';

const ActorInputSchema = z.object({
  keywords: z.array(z.string().min(1)).optional().default(['notion']),
  appIds: z.array(z.string().min(1)).optional().default(['1232780281']),
  country: z.string().min(2).max(2).optional().default('us'),
  maxAppsPerKeyword: z.number().int().min(0).max(50).optional().default(10),
  maxReviewsPerApp: z.number().int().min(0).max(100).optional().default(15),
  timeoutMs: z.number().int().min(1000).max(30000).optional().default(10000),
});

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > 1024 * 1024) throw new Error('Request payload exceeds 1MB limit');
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  return text ? JSON.parse(text) : undefined;
}

/**
 * Starts the Apify Standby Server Actor HTTP listener at /mcp with multi-tenant PPE billing.
 */
export async function startStandbyAppStoreMcpServer(options?: {
  port?: number;
  chargeFn?: (
    eventName: 'app-analyzed' | 'review-extracted',
    count: number,
    requestId?: string
  ) => Promise<{ chargedCount: number; reason?: string }>;
}): Promise<{ httpServer: http.Server; port: number; close: () => Promise<void> }> {
  const envPort = Number(process.env.PORT || process.env.ACTOR_WEB_SERVER_PORT || 0) || undefined;
  const targetPort = options?.port ?? envPort ?? (Actor.config.get('standbyPort') || 8080);
  const chargeFn =
    options?.chargeFn ??
    (async (eventName: 'app-analyzed' | 'review-extracted', count: number, requestId?: string) => {
      const pricingInfo = Actor.getChargingManager().getPricingInfo();
      if (!pricingInfo.isPayPerEvent) return { chargedCount: count };
      const res = await Actor.charge({
        eventName,
        count,
        requestId,
        idempotencyKey: requestId ? `req-${requestId}-${crypto.randomUUID()}` : crypto.randomUUID(),
      });
      return {
        chargedCount: res.chargedCount,
        reason: res.chargedCount < 1 ? 'Pay-per-event budget limit reached.' : undefined,
      };
    });

  const httpServer = http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    if (req.headers['x-apify-container-server-readiness-probe']) {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('Readiness probe OK\n');
      return;
    }
    const reqUrl = new URL(req.url ?? '/', 'http://localhost');
    if (reqUrl.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', mode: 'standby-mcp' }));
      return;
    }
    if (reqUrl.pathname !== '/mcp') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'not_found', expectedMcpPath: '/mcp' }));
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'method_not_allowed', message: 'Standby /mcp expects POST JSON-RPC.' }));
      return;
    }

    const reqIdHdr = req.headers['x-actor-request-id'] ?? req.headers['x-apify-request-id'];
    const apifyRequestId = Array.isArray(reqIdHdr) ? reqIdHdr[0] : reqIdHdr;

    try {
      const parsedBody = await readJsonBody(req);
      const server = createAppStoreMcpServer({
        onCharge: (eventName, count) => chargeFn(eventName, count, apifyRequestId),
      });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, parsedBody);
    } catch (err) {
      log.error('Standby App Store MCP request failed', { error: err instanceof Error ? err.message : String(err) });
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'internal_error' }));
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(targetPort, () => {
      httpServer.removeListener('error', reject);
      resolve();
    });
  });

  const addr = httpServer.address();
  return {
    httpServer,
    port: typeof addr === 'object' && addr ? addr.port : targetPort,
    close: () => new Promise<void>((resolve, reject) => httpServer.close((e) => (e ? reject(e) : resolve()))),
  };
}

/**
 * Executes batch Apple App Store ASO + reviews extraction, applying PPE billing and writing SUMMARY.
 */
export async function runBatchAppStoreAso(
  rawInput: unknown
): Promise<{ appsAnalyzed: number; reviewsExtracted: number; stoppedByBudget: boolean }> {
  const inputObj = rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {};
  const hasKeywords = Array.isArray(inputObj.keywords) && inputObj.keywords.length > 0;
  const hasAppIds = Array.isArray(inputObj.appIds) && inputObj.appIds.length > 0;
  const parsed = ActorInputSchema.parse(
    hasKeywords || hasAppIds
      ? inputObj
      : {
          ...inputObj,
          keywords: ['notion'],
          appIds: ['1232780281'],
        }
  );

  const isPayPerEvent = Actor.getChargingManager().getPricingInfo().isPayPerEvent;
  let appsAnalyzed = 0;
  let reviewsExtracted = 0;
  let stoppedByBudget = false;
  const seenAppIds = new Set<string>();

  if (parsed.maxAppsPerKeyword > 0) {
    for (const keyword of parsed.keywords) {
      const apps = await searchAppStoreAso({
        keyword,
        country: parsed.country,
        limit: parsed.maxAppsPerKeyword,
        timeoutMs: parsed.timeoutMs,
      });
      for (const app of apps) {
        if (isPayPerEvent) {
          const charge = await Actor.charge({
            eventName: 'app-analyzed',
            count: 1,
            idempotencyKey: `kw-${crypto.createHash('sha256').update(`${keyword}:${app.appId}`).digest('hex').slice(0, 12)}-${appsAnalyzed}`,
          });
          if (charge.chargedCount < 1) {
            stoppedByBudget = true;
            break;
          }
        }
        await Actor.pushData(app);
        appsAnalyzed += 1;
        seenAppIds.add(app.appId);
      }
      if (stoppedByBudget) break;
    }
  }

  if (!stoppedByBudget) {
    for (const appId of parsed.appIds) {
      const app = await lookupAppById({ appId, country: parsed.country, timeoutMs: parsed.timeoutMs });
      if (app && !seenAppIds.has(app.appId)) {
        if (isPayPerEvent) {
          const charge = await Actor.charge({
            eventName: 'app-analyzed',
            count: 1,
            idempotencyKey: `app-${app.appId}-${appsAnalyzed}`,
          });
          if (charge.chargedCount < 1) {
            stoppedByBudget = true;
            break;
          }
        }
        await Actor.pushData(app);
        appsAnalyzed += 1;
        seenAppIds.add(app.appId);
      }
      if (parsed.maxReviewsPerApp > 0) {
        const { reviews } = await fetchAppStoreReviews({
          appId,
          appName: app?.appName,
          appUrl: app?.appUrl,
          country: parsed.country,
          maxReviews: parsed.maxReviewsPerApp,
          timeoutMs: parsed.timeoutMs,
        });
        let toPush = reviews;
        if (isPayPerEvent && toPush.length > 0) {
          const charge = await Actor.charge({
            eventName: 'review-extracted',
            count: toPush.length,
            idempotencyKey: `rev-${appId}-${reviewsExtracted}`,
          });
          if (charge.chargedCount < toPush.length) {
            stoppedByBudget = true;
            toPush = toPush.slice(0, Math.max(0, charge.chargedCount));
          }
        }
        if (toPush.length > 0) {
          await Actor.pushData(toPush);
          reviewsExtracted += toPush.length;
        }
      }
      if (stoppedByBudget) break;
    }
  }

  const summary = { appsAnalyzed, reviewsExtracted, stoppedByBudget };
  await Actor.setValue('SUMMARY', summary);
  return summary;
}

/**
 * Starts the local stdio MCP transport (default for Glama, Claude Desktop, Cursor, and self-hosted CLI).
 */
export async function startStdioMcpServer(options?: { allowPrivateHosts?: boolean }): Promise<void> {
  const server = createAppStoreMcpServer();
  const transport = new StdioServerTransport();
  const shutdown = async () => {
    try { await transport.close(); } catch {}
    try { await server.close(); } catch {}
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
  await server.connect(transport);
}

async function main(): Promise<void> {
  const isExplicitStdio = process.argv.includes('--stdio') || process.env.MCP_TRANSPORT === 'stdio';
  const isExplicitHttp =
    process.argv.includes('--http') ||
    process.env.APIFY_META_ORIGIN === 'STANDBY' ||
    process.env.MCP_STANDBY_MODE === 'true' ||
    process.env.MCP_TRANSPORT === 'http';
  const isApifyBatch =
    process.argv.includes('--batch') ||
    process.env.APIFY_IS_AT_HOME === '1' ||
    Boolean(process.env.APIFY_ACTOR_RUN_ID);

  const useStdio = isExplicitStdio || (!isExplicitHttp && !isApifyBatch);
  if (useStdio) {
    await startStdioMcpServer();
    return;
  }

  const inApifyCloud = process.env.APIFY_IS_AT_HOME === '1' || process.env.APIFY_META_ORIGIN === 'STANDBY';
  if (inApifyCloud || isApifyBatch) {
    await Actor.init();
  }

  if (isExplicitHttp) {
    const standby = await startStandbyAppStoreMcpServer();
    log.info('Standby Streamable HTTP MCP server listening', { port: standby.port, path: '/mcp' });
    const shutdown = async () => {
      await standby.close();
      if (inApifyCloud) await Actor.exit();
    };
    process.once('SIGINT', () => void shutdown());
    process.once('SIGTERM', () => void shutdown());
    return;
  }

  try {
    const rawInput = await Actor.getInput();
    const summary = await runBatchAppStoreAso(rawInput ?? {});
    log.info('Batch run finished', summary);
  } finally {
    await Actor.exit();
  }
}

const isEntrypoint = Boolean(
  process.argv[1] && (process.argv[1].endsWith('main.js') || process.argv[1].endsWith('main.ts'))
);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
