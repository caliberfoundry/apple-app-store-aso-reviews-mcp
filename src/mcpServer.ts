import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fetchAppStoreReviews, lookupAppById, searchAppStoreAso } from './itunes.js';

export interface McpServerOptions {
  onCharge?: (eventName: 'app-analyzed' | 'review-extracted', count: number) => Promise<{ chargedCount: number; reason?: string }>;
}

/**
 * Builds an MCP server exposing read-only Apple App Store ASO search and reviews extraction tools.
 */
export function createAppStoreMcpServer(options?: McpServerOptions): McpServer {
  const server = new McpServer({
    name: 'caliberfoundry-apple-app-store-aso',
    version: '1.0.0',
  });

  server.registerTool(
    'search_app_store_aso',
    {
      title: 'Search App Store ASO Rankings',
      description: 'Use for App Store Optimization (ASO) keyword research or finding iOS app IDs. Returns ranked search positions (1..N), developer, category, price, average rating, rating count, and current version for any country storefront.',
      inputSchema: {
        keyword: z.string().min(1).describe('ASO search query (e.g. notion, invoice tracker).'),
        country: z.string().length(2).optional().default('us').describe('Two-letter storefront country code.'),
        limit: z.number().int().min(1).max(50).optional().default(10).describe('Maximum ranked apps to return.'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ keyword, country, limit }) => {
      let apps = await searchAppStoreAso({ keyword, country, limit });
      if (options?.onCharge && apps.length > 0) {
        const res = await options.onCharge('app-analyzed', apps.length);
        if (res.chargedCount < 1) {
          return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: 'charge_limit_reached', reason: res.reason }) }] };
        }
        apps = apps.slice(0, res.chargedCount);
      }
      return { content: [{ type: 'text', text: JSON.stringify({ keyword, country, count: apps.length, apps }, null, 2) }] };
    }
  );

  server.registerTool(
    'extract_app_reviews',
    {
      title: 'Extract App Store Customer Reviews & Rating Breakdown',
      description: 'Use when mining iOS user reviews and bug/feature sentiment. Given any numeric Apple App Store appId, returns app metadata, recent customer reviews, and exact 1-to-5 star breakdown.',
      inputSchema: {
        appId: z.string().min(3).describe('Numeric Apple App Store app ID (e.g. 1232780281).'),
        country: z.string().length(2).optional().default('us').describe('Two-letter storefront country code.'),
        maxReviews: z.number().int().min(1).max(100).optional().default(20).describe('Max recent reviews to fetch.'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ appId, country, maxReviews }) => {
      const app = await lookupAppById({ appId, country });
      const fetched = await fetchAppStoreReviews({
        appId,
        appName: app?.appName,
        appUrl: app?.appUrl,
        country,
        maxReviews,
      });
      if (options?.onCharge && fetched.reviews.length > 0) {
        const res = await options.onCharge('review-extracted', fetched.reviews.length);
        if (res.chargedCount < 1) {
          return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: 'charge_limit_reached', reason: res.reason }) }] };
        }
        fetched.reviews = fetched.reviews.slice(0, res.chargedCount);
      }
      return { content: [{ type: 'text', text: JSON.stringify({ app, ...fetched }, null, 2) }] };
    }
  );

  return server;
}
