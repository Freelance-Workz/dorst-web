import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** @type {import('next').NextConfig} */
const isGithubPages = process.env.GITHUB_PAGES === 'true'
const repoName = process.env.GITHUB_REPOSITORY?.split('/')[1] ?? 'dorst-web'
const basePath = isGithubPages ? `/${repoName}` : ''
const configDir = path.dirname(fileURLToPath(import.meta.url))

// Sent with every response on any host (Vercel, `next start`, a container). The
// Content-Security-Policy is not here: it carries a per-request nonce and is set
// in middleware.ts.
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
]

const nextConfig = {
  // Do not advertise the framework (X-Powered-By: Next.js).
  poweredByHeader: false,
  // Response headers need a server; the GitHub Pages export is static files only.
  ...(isGithubPages
    ? {}
    : {
        async headers() {
          return [
            { source: '/:path*', headers: securityHeaders },
            // Partner material: reachable by link, but keep it out of search results.
            {
              source: '/brand-book/:path*',
              headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
            },
          ]
        },
      }),
  // Static export only for GitHub Pages. Local `next dev` and Vercel need a
  // normal Next server so middleware (age gate) can run.
  ...(isGithubPages ? { output: 'export' } : {}),
  basePath,
  assetPrefix: basePath || undefined,
  trailingSlash: true,
  env: {
    NEXT_PUBLIC_BASE_PATH: basePath,
    // '1' on the GitHub Pages export: no API routes there, so features that
    // need them (the partner feedback widget) stay off.
    NEXT_PUBLIC_STATIC_EXPORT: isGithubPages ? '1' : '',
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  // Avoid picking up /home/.../Dev/package-lock.json as the workspace root.
  turbopack: {
    root: configDir,
  },
}

export default nextConfig
