# Affiliate Marketplace Integration (Shopee Affiliate & TikTok Shop)

LarisPosting menyediakan integrasi **100% gratis** ke API resmi **Shopee Affiliate Open API (Indonesia)** dan **TikTok Shop Open API v2** tanpa layanan berbayar (tanpa Apify, tanpa Workato, tanpa scraping/bypass CAPTCHA).

Prinsip fail-closed berlaku penuh: jika kredensial `.env` belum diisi, endpoint/CLI/MCP mengembalikan status `503` dengan kode `SHOPEE_AFFILIATE_NOT_CONFIGURED` atau `TIKTOK_SHOP_NOT_CONFIGURED` tanpa data palsu.

## 1. Setup Gratis di `.env`

### Shopee Affiliate Open API (Gratis)
1. Buka dashboard [Shopee Affiliate Indonesia](https://affiliate.shopee.co.id/) -> menu **Open API**.
2. Ambil `AppID` dan `Secret` Anda.
3. Tambahkan ke `.env`:

```env
SHOPEE_AFFILIATE_APP_ID=your_app_id
SHOPEE_AFFILIATE_SECRET=your_secret
# Opsional (default resmi Indonesia):
# SHOPEE_AFFILIATE_ENDPOINT=https://open-api.affiliate.shopee.co.id/graphql
```

### TikTok Shop Open API v2 (Gratis via Partner Center)
1. Daftar aplikasi gratis di [TikTok Shop Partner Center](https://partner.tiktokshop.com/).
2. Ambil `App Key`, `App Secret`, `Access Token`, dan `Shop Cipher`.
3. Tambahkan ke `.env`:

```env
TIKTOK_SHOP_APP_KEY=your_app_key
TIKTOK_SHOP_APP_SECRET=your_app_secret
TIKTOK_SHOP_ACCESS_TOKEN=your_access_token
TIKTOK_SHOP_CIPHER=your_shop_cipher
```

## 2. REST API Endpoints

- `GET /api/affiliate/integrations/status` — cek status koneksi Shopee & TikTok Shop.
- `GET /api/affiliate/shopee/search?q=<keyword>&sort=commission|sales|relevant&limit=12&page=1` — cari produk & komisi Shopee Affiliate.
- `POST /api/affiliate/shopee/shortlink` — body `{ "originUrl": "https://shopee.co.id/...", "subIds": ["ig", "threads"] }`.
- `GET /api/affiliate/tiktok/search?q=<keyword>&limit=12&pageToken=` — cari produk katalog TikTok Shop.
- `POST /api/affiliate/marketplace/import` — simpan produk Shopee/TikTok langsung ke Affiliate Vault (termasuk unduh foto terverifikasi CDN resmi + cegah duplikat URL).

## 3. Agent CLI Commands

```bash
node scripts/agent-cli.js affiliate integrations
node scripts/agent-cli.js affiliate shopee-search "helm bogo" --sort=commission --limit=10
node scripts/agent-cli.js affiliate shopee-search "helm bogo" --import
node scripts/agent-cli.js affiliate shopee-link "https://shopee.co.id/..." --sub-ids=threads,promo
node scripts/agent-cli.js affiliate tiktok-search "jaket motor" --limit=10
```

## 4. Free Local MCP Server (Stdio)

LarisPosting menyertakan MCP server lokal tanpa dependency tambahan:

```bash
node scripts/mcp-server.js
```

Konfigurasi MCP client (Claude Desktop / Cursor / T3 Code):

```json
{
  "mcpServers": {
    "larisposting-affiliate": {
      "command": "node",
      "args": ["D:/Projects/Project Mandiri/automation-post/scripts/mcp-server.js"]
    }
  }
}
```

Tools MCP yang tersedia:
- `affiliate_integrations_status`
- `shopee_search_offers`
- `shopee_generate_shortlink`
- `tiktok_search_products`
- `affiliate_vault_list`
- `affiliate_vault_import`
