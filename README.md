# Apple App Store ASO, Keyword Rank & Reviews Intel (Batch + Standby MCP)

[![M8ven Score](https://m8ven.ai/badge/mcp/caliberfoundry-apple-app-store-aso-reviews-mcp-upq4vx?v=dfdd18696fba71f8d29b42b916b97363)](https://m8ven.ai/mcp/caliberfoundry/apple-app-store-aso-reviews-mcp?s=readme)

Extract **App Store search rankings**, full app metadata, version scores, and recent **customer reviews** across any country storefront using Apple's official iTunes Search, Lookup, and Customer Reviews JSON feeds — zero headless browser, zero proxies.

Built by **Caliber Foundry** (`https://caliberfoundry.com/`). Works both as an **Apify Batch Actor** and as a real-time **Apify Server Actor (`/mcp`)** via `https://caliberfoundry--apple-app-store-aso-reviews-mcp.apify.actor/mcp`.

## Features & Standby MCP Tools

1. **`search_app_store_aso`**: Ranks apps (`1..N`) for any keyword and storefront (`us`, `gb`, `de`, `jp`, etc.), extracting bundle ID, developer, category, price, current version, rating average, and rating count.
2. **`extract_app_reviews`**: Fetches paginated iTunes RSS customer reviews with rating star counts (`1–5`), app version tags, author, and computed star breakdown (`ratingBreakdown`).

## Pricing (Pay-Per-Event)

| Event | Free | Bronze | Silver | Gold |
| :--- | :--- | :--- | :--- | :--- |
| **`app-analyzed`** | `$0.002` (`$2.00 / 1K`) | `$0.0018` | `$0.0016` | `$0.0014` |
| **`review-extracted`** | `$0.0005` (`$0.50 / 1K`) | `$0.00045` | `$0.0004` | `$0.00035` |
