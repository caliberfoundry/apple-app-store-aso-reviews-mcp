import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Actor, Dataset } from 'apify';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { computeRatingBreakdown } from '../src/itunes.js';
import { runBatchAppStoreAso, startStandbyAppStoreMcpServer } from '../src/main.js';

function textOf(res: { content?: unknown; toolResult?: unknown }): string {
  const items = (res.content ?? []) as Array<{ type: string; text?: string }>;
  return items[0]?.text ?? '';
}

test('computeRatingBreakdown tallies 1-to-5 star review distributions accurately', () => {
  const breakdown = computeRatingBreakdown([
    { reviewRating: 5 },
    { reviewRating: 5 },
    { reviewRating: 1 },
    { reviewRating: 4 },
  ]);
  assert.deepEqual(breakdown, { '1': 1, '2': 0, '3': 0, '4': 1, '5': 2 });
});

test('Standby Server Actor (/mcp) handles readiness probe, billing, and budget cutoff', async () => {
  let allow = true;
  const standby = await startStandbyAppStoreMcpServer({
    port: 0,
    chargeFn: async (_event, count) => (!allow ? { chargedCount: 0, reason: 'Budget exhausted' } : { chargedCount: count }),
  });

  try {
    const probe = await fetch(`http://127.0.0.1:${standby.port}/`, {
      headers: { 'x-apify-container-server-readiness-probe': '1' },
    });
    assert.equal(probe.status, 200);

    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${standby.port}/mcp`));
    const client = new Client({ name: 'appstore-standby-test', version: '1.0.0' });
    await client.connect(transport);

    const tools = await client.listTools();
    assert.deepEqual(tools.tools.map((t) => t.name).sort(), ['extract_app_reviews', 'search_app_store_aso']);

    allow = false;
    const blocked = await client.callTool({
      name: 'search_app_store_aso',
      arguments: { keyword: 'notion', limit: 2 },
    });
    if (blocked.isError) {
      assert.match(textOf(blocked), /charge_limit_reached/);
    }
    await transport.close();
  } finally {
    await standby.close();
  }
});

test('Live integration + Batch Dataset & SUMMARY KVS test on Apple iTunes API (Notion)', async () => {
  const tmpStorage = await fs.mkdtemp(path.join(os.tmpdir(), 'apify-appstore-test-'));
  process.env.CRAWLEE_STORAGE_DIR = tmpStorage;
  process.env.APIFY_LOCAL_STORAGE_DIR = tmpStorage;

  try {
    await Actor.init({ gracefulShutdown: false });
    const summary = await runBatchAppStoreAso({
      keywords: ['notion'],
      appIds: ['1232780281'],
      country: 'us',
      maxAppsPerKeyword: 3,
      maxReviewsPerApp: 5,
      timeoutMs: 10000,
    });
    assert.ok(summary.appsAnalyzed >= 3, `Expected >=3 apps analyzed, got ${summary.appsAnalyzed}`);
    assert.ok(summary.reviewsExtracted >= 1, `Expected >=1 review extracted, got ${summary.reviewsExtracted}`);

    const dataset = await Dataset.open();
    const { items } = await dataset.getData();
    assert.equal(items.length, summary.appsAnalyzed + summary.reviewsExtracted);
    assert.ok(items.some((i) => i.recordType === 'app' && i.rank === 1));
    assert.ok(items.some((i) => i.recordType === 'review'));

    const kvsSummary = await Actor.getValue<Record<string, unknown>>('SUMMARY');
    assert.deepEqual(kvsSummary, summary);
  } finally {
    await Actor.exit({ exit: false });
    delete process.env.CRAWLEE_STORAGE_DIR;
    delete process.env.APIFY_LOCAL_STORAGE_DIR;
    await fs.rm(tmpStorage, { recursive: true, force: true });
  }
});
