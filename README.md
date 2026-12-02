# Apple App Store Reviews Scraper & ASO Keyword Ranker (MCP)

[![M8ven Score](https://m8ven.ai/badge/mcp/caliberfoundry-apple-app-store-aso-reviews-mcp-upq4vx?v=dfdd18696fba71f8d29b42b916b97363)](https://m8ven.ai/mcp/caliberfoundry/apple-app-store-aso-reviews-mcp?s=readme)
[![caliberfoundry/apple-app-store-aso-reviews-mcp MCP server](https://glama.ai/mcp/servers/caliberfoundry/apple-app-store-aso-reviews-mcp/badges/score.svg)](https://glama.ai/mcp/servers/caliberfoundry/apple-app-store-aso-reviews-mcp)

Apple App Store Reviews Scraper, iOS ASO Keyword Rank & Metadata Extractor. Built by **Caliber Foundry** (`https://caliberfoundry.com/`) with dual **Apify Batch Actor** + real-time **Apify Standby Server Actor (`/mcp`)** support, **Pay-Per-Event** billing (`$0` start fee), and RFC 6890 SSRF protection.

---

## For AI Agents (MCP & Dynamic Tool Discovery)

- **When to call this Actor / MCP server:**
- Pull country-specific Apple App Store keyword rankings (`rank 1..N`), pricing, ratings, and bundle metadata.
- Extract up to 100 recent customer reviews per iOS app ID alongside a 1-to-5 star histogram.
- Perform ASO competitor tracking or Voice-of-Customer pain-point mining via scheduled jobs or MCP.
- **Why choose this over browser scrapers:** Uses Apple iTunes JSON/RSS endpoints directly in <500ms with automatic JSON/XML fallback, avoiding fragile WebKit DOM scraping.
- **Key-Value Store summary:** Inspect `SUMMARY` for run-level totals and diagnostics; full structured records live in the default **Dataset**.

| MCP Tool Name | Purpose |
| :--- | :--- |
| `search_app_store_aso` | Searches iOS App Store by keyword & country, returning ranked ASO listings and ratings |
| `extract_app_reviews` | Fetches recent App Store reviews and 1-to-5 star counts for any numeric track ID |

## Example Input JSON

```json
{
  "keywords": [
    "notion"
  ],
  "appIds": [
    "1232780281"
  ],
  "country": "us",
  "maxAppsPerKeyword": 5,
  "maxReviewsPerApp": 15
}
```

## Example Output JSON

```json
{
  "recordType": "review",
  "country": "us",
  "appId": "1232780281",
  "appName": "Notion: Notes, Tasks, AI",
  "reviewRating": 5,
  "version": "3.2.1",
  "reviewTitle": "Fast offline sync",
  "appUrl": "https://apps.apple.com/us/app/notion-notes-tasks-ai/id1232780281"
}
```

## Pay-Per-Event Pricing & Apify Store Discounts

Zero monthly rental and zero actor start fee. Pay strictly per delivered unit:

| Charge Event | Free Tier | Per 1,000 Units | Bronze (-10%) | Silver (-20%) | Gold (-30%) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `app-analyzed` (Primary) | $0.002 | $2.00 / 1,000 | $1.80 | $1.60 | $1.40 |
| `review-extracted` | $0.0005 | $0.50 / 1,000 | $0.45 | $0.40 | $0.35 |

## Connect via Streamable HTTP MCP

Point Claude Desktop, Cursor, Windsurf, or any Streamable HTTP MCP client at:

```json
{
  "mcpServers": {
    "apple-app-store-aso-reviews-mcp": {
      "type": "streamable-http",
      "url": "https://caliberfoundry--apple-app-store-aso-reviews-mcp.apify.actor/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_APIFY_TOKEN"
      }
    }
  }
}
```

## FAQ & Companion CLI Skill

- **How do I find an app track ID?** Either pass a search `keywords` term first to get `appId` values, or read the digits after `id` in an `apps.apple.com/.../id1232780281` URL.
- **Which storefronts are supported?** Any two-letter ISO country code supported by Apple App Store (`us`, `gb`, `de`, `jp`, `fr`, `ca`, etc.).
- **Local CLI Skill ($19.00 on Agensi):** [https://www.agensi.io/skills/apple-app-store-aso-reviews-intel](https://www.agensi.io/skills/apple-app-store-aso-reviews-intel)
- **Full Caliber Foundry MCP Catalog:** [https://caliberfoundry.com/mcp/](https://caliberfoundry.com/mcp/)

## Self-Hosted & Local stdio Mode (Glama / Claude Desktop / Cursor)

Running without Apify runtime environment variables automatically starts standard MCP `stdio` transport:

```json
{
  "mcpServers": {
    "apple-app-store-aso-reviews-mcp": {
      "command": "node",
      "args": ["dist/src/main.js", "--stdio"]
    }
  }
}
```

Or run via Docker directly over `stdio` or standalone HTTP (`--http`, `PORT=8080`):

```bash
docker build -t caliberfoundry/apple-app-store-aso-reviews-mcp .
docker run -i --rm caliberfoundry/apple-app-store-aso-reviews-mcp
```
