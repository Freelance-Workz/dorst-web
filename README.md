# Dorst Brewery — website

Next.js site for [Dorst Brewery](https://dorst.top).

## Local development

```bash
pnpm install
pnpm dev
```

Open http://localhost:3000 (or the port Next.js prints if 3000 is busy).

## Deploy

### Vercel (primary — dorst.top)

Connect the repo and deploy from `main`. Add custom domain **dorst.top**. Do **not** set `GITHUB_PAGES` on Vercel (that would add a `/dorst-web` basePath).

Copy `.env.example` to `.env.local` and fill in the values for local development.

Production env on Vercel must include:

```env
NEXT_PUBLIC_ERP_API_URL=https://app.dorst.top
B2C_PROXY_SECRET=<32+ random characters, the same value as on the ERP project>
```

Checkout refuses orders on Production (`500 CONFIG`) until `B2C_PROXY_SECRET` is set here and on the ERP.

### Security headers

`next.config.mjs` sends the fixed security headers on every response. `middleware.ts` adds the Content-Security-Policy, which carries a per-request nonce; because of that nonce every page is rendered per request (`app/layout.tsx`), not prerendered. Do not add security headers to `vercel.json`. After changing either file, check a Preview deployment: `curl -I https://<preview>/partners/` must show one `content-security-policy` header containing `'nonce-`, and the age gate, `/shop/checkout` (captcha) and `/partners` must still work in a browser.

Partner portal lives at **https://dorst.top/partners/** and calls the ERP at `app.dorst.top`.

### Brand assets

- Logo and beer labels live in `public/brand/` and `public/labels/`.
- The **brand book** is a single self-contained HTML file at `public/brand-book/index.html` (~8 MB), served at `/brand-book/`. Age-gate is skipped for that path. Partner-portal download for logged-in partners is planned next; keep this as the only copy of the asset.

Partner portal (`/partners`) authenticates against the ERP via `NEXT_PUBLIC_ERP_API_URL` (EIK + emailed password). That value is the **ERP website origin** (local `http://localhost:<erp-port>`, production `https://app.dorst.top`). Put it in `dorst-web/.env.local` for local, and as a Vercel env for `dorst.top`. Tracking at `/partners/tracking` uses the partner session.

### Staging (Vercel Preview → staging ERP)

Preview deployments are the staging website: they call the **staging** ERP, never `app.dorst.top`.

1. Vercel → this project → Settings → Environment Variables, scope **Preview** only:
   - `NEXT_PUBLIC_ERP_API_URL=https://dorst-erp-crm-staging.vercel.app`
   - `NEXT_PUBLIC_SANDBOX=1` (sandbox banner + noindex; ignored on production builds)
2. Create a long-lived `staging` branch and give it a stable domain: Settings → Domains → add e.g. `staging.dorst.top`, **Git Branch** = `staging`.
3. In the ERP's Vercel **Preview** env, add that origin to `PARTNER_CORS_ORIGINS` and set `PARTNER_PORTAL_LOGIN_URL` to `<origin>/partners/`, then redeploy the ERP staging.
4. If Deployment Protection is on for previews, allow the staging domain (or management cannot open it without a Vercel login).
5. B2C checkout uses Turnstile: add the staging domain to the widget's allowed hostnames.

### Partner feedback → GitHub issue → agent PR (pr-goblin)

Signed-in partners on `/partners` get a **Feedback** tab ([pr-goblin](https://github.com/Rumi-Shamz/pr-goblin), vendored in `vendor/pr-goblin/`). A report becomes an issue on this repo, and the scheduled runner (`.github/workflows/goblin.yml`) has an agent open a fix PR into `staging`. Nothing merges on its own.

- **Who:** signed-in partners only. The portal trades the partner's ERP token for a 1-hour HttpOnly cookie (`POST /api/feedback/session`, checked against the ERP's `/api/partner/me`); `/api/feedback` accepts reports only with that cookie and signs the reporter, so partner reports are trusted. Public visitors get no widget.
- **Public repo:** issues are public. A report names the partner only as `partner:<ERP client id>`, and carries no screenshot, console/network logs or referrer. What the partner types is published as written. `goblin-lock.yml` locks these issues so only collaborators can comment (the agent reads comments).
- **Off by default:** the widget appears only when `PR_GOBLIN_GITHUB_TOKEN` and `PR_GOBLIN_TRUST_SECRET` are set on Vercel (see `.env.example`); the runner only when the repo variable `GOBLIN_ENABLED` is `true`. Never on GitHub Pages (no API routes).
- **Tests:** `node --test 'tests/*.test.mjs'` (Node 22.18+).

### GitHub Pages (static preview only)

A workflow builds a **static export** for preview/demo. API routes and middleware do not run on Pages.

1. **Settings → Pages → Source:** GitHub Actions
2. Push to `main`, or run **Actions → Deploy to GitHub Pages**

Preview URL depends on the GitHub org that owns the Pages site (this repo’s `origin` is `Rumi-Shamz/dorst-web`).

To test the Pages build locally:

```bash
GITHUB_PAGES=true GITHUB_REPOSITORY=Rumi-Shamz/dorst-web pnpm build
npx serve out -p 3001
# → http://localhost:3001/dorst-web/
```
