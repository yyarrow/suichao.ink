# 随抄帖 (suichao.ink)

> 所爱皆可临 —— 拍下或粘贴任意文稿，即刻化作可临摹、可精析、可打印的现代中式硬笔电子字帖。

## Stack
- **Framework**: Next.js (App Router) + React 19 + TypeScript
- **Hosting**: Vercel (`regions: ["hkg1", "sin1"]` for Asia-Pacific speed, account `yuanyanva-7250` / team `ian1995`)
- **DNS / CDN**: Cloudflare (`suichao.warmbeing.com`, orange-cloud proxy ON, SSL Full Strict; `/fonts/*` cached `immutable` for 1 year on Cloudflare APAC edge)
- **OCR**: OpenRouter Vision API (`/api/ocr`, key via `OPENROUTER_API_KEY` in Vercel env)
- **Cross-Device Sync**: 4-digit code relay (`/api/sync` + `/api/sync/[code]`) backed by Upstash Redis REST (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`, 24h TTL; automatic in-memory fallback locally)

## Local Development
```bash
npm install
cp .env.example .env.local # fill OPENROUTER_API_KEY (optional for local UI work)
npm run dev
```

## Verification
```bash
npm run typecheck
npm run build
```

## Deployment & Domain Notes
- Never commit `.env.local` or API keys. All credentials live in Vercel Environment Variables.
- **Cloudflare Free SSL**: Universal SSL covers `*.warmbeing.com` (1st-level subdomain such as `suichao.warmbeing.com`). 2nd-level subdomains (`suichao.ink.warmbeing.com`) require Cloudflare Advanced Certificate Manager ($10/mo) when proxied; prefer `suichao.warmbeing.com` or root `suichao.ink` if purchased separately.
- **Fonts**: Three local commercial-free genuine hard-pen fonts live under `public/fonts/` (`ZhangQingPingKai`, `ZhangQingPingXing`, `MaokenYingBiKaiShuJ`). Prefer `.woff2` for 50%+ bandwidth savings on Cloudflare CDN.
