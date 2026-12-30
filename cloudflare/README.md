# SuperNote Cloudflare Sync & iPhone PWA Deployment

This Worker hosts both:
1. **The SuperNote iPhone PWA** (built from `../dist`) on HTTPS
2. **The Multi-Device Sync API** (`/api/sync/*`) backed by **Cloudflare D1** (boards, metadata, and chunked assets out of the box) with optional **Cloudflare R2** for large attachments

## 1. Install Dependencies & Login

```bash
cd cloudflare
npm install
npx wrangler login
```

## 2. Create D1 Database & Configure `wrangler.jsonc`

```bash
npx wrangler d1 create supernote-db --location=apac
cp wrangler.example.jsonc wrangler.jsonc
```

Replace `REPLACE_WITH_D1_DATABASE_ID` in `cloudflare/wrangler.jsonc` with the `database_id` returned above.

> **Optional R2 storage (10 GB free):** If you have R2 enabled in the Cloudflare Dashboard, create a bucket with `npx wrangler r2 bucket create supernote-assets --location=apac` and uncomment `r2_buckets` in `wrangler.jsonc`. Without R2, assets are automatically stored as streaming 512 KB chunks in D1 (5 GB free, no credit card required).

## 3. Initialize D1 Schema

```bash
npm run db:migrate:remote
```

## 4. Set Your Private Sync Token

Generate a strong random token and save it as a Worker secret (never commit it to Git):

```bash
openssl rand -hex 24
npx wrangler secret put SYNC_TOKEN
```

## 5. Build Frontend & Deploy

```bash
npm run cf-typegen
npm run deploy
```

Wrangler will output your HTTPS URL, e.g.:
`https://supernote-sync.<your-subdomain>.workers.dev`

## 6. Connect Desktop & iPhone

- **Mac / Windows Desktop App**: Open **Settings → Cloud Sync (Cloudflare)**, enable sync, paste the Worker URL and `SYNC_TOKEN`, then click **Save & sync now**.
- **iPhone PWA**: Open the Worker URL in Safari → tap **Share → Add to Home Screen** → open from Home Screen → **Settings → Cloud Sync (Cloudflare)** → enable sync and paste `SYNC_TOKEN` (the server URL is filled automatically) → tap **Save & sync now**.
