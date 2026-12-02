import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

const CSP_HEADER = 'Content-Security-Policy'
const isDev = process.env.NODE_ENV === 'development'

/** Origin of the ERP the browser calls (partner portal, catalogue, locations). */
function erpOrigin(): string {
  try {
    return new URL(process.env.NEXT_PUBLIC_ERP_API_URL ?? '').origin
  } catch {
    return ''
  }
}
const ERP_ORIGIN = erpOrigin()

/**
 * Policy for every page Next.js renders. Scripts run only when they carry this
 * request's nonce, or were loaded by a script that does ('strict-dynamic'), so an
 * injected <script> cannot run and cannot read the partner token in sessionStorage.
 * Next.js stamps the nonce on its own scripts; that needs per-request rendering,
 * which app/layout.tsx forces.
 *
 * - style-src keeps 'unsafe-inline': the site styles with style={{...}} attributes.
 * - challenges.cloudflare.com: Turnstile on /shop/checkout (script + iframe). The
 *   host entry in script-src is only a fallback for browsers without 'strict-dynamic'.
 * - connect-src: this site and the ERP only, so page scripts cannot post data elsewhere.
 */
function pageCsp(nonce: string, https: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://challenges.cloudflare.com${isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${ERP_ORIGIN ? ` ${ERP_ORIGIN}` : ''}${isDev ? ' ws: wss:' : ''}`,
    'frame-src https://challenges.cloudflare.com',
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(https ? ['upgrade-insecure-requests'] : []),
  ].join('; ')
}

/**
 * The brand book is one self-contained HTML file (inline scripts and styles, images
 * and fonts as data:/blob:). It may run its own inline code and show images and fonts
 * from this site, but it cannot load outside scripts or send data anywhere.
 */
const BRAND_BOOK_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

/** JSON only: nothing in an API response should ever be rendered or framed. */
const API_CSP = "default-src 'none'; frame-ancestors 'none'"

function withCsp(response: NextResponse, csp: string): NextResponse {
  response.headers.set(CSP_HEADER, csp)
  return response
}

// Age gate applies to the marketing site — partner portal is at /partners
export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl

  // Static assets and Next.js internals: no age gate, no page policy.
  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/favicon') ||
    pathname.startsWith('/icon') ||
    pathname.startsWith('/apple-icon') ||
    pathname.endsWith('.png') ||
    pathname.endsWith('.svg') ||
    pathname.endsWith('.ico') ||
    pathname.endsWith('.jpg') ||
    pathname.endsWith('.webp')
  ) {
    return NextResponse.next()
  }

  if (pathname.startsWith('/api')) {
    return withCsp(NextResponse.next(), API_CSP)
  }

  if (pathname === '/brand-book/index.html') {
    return withCsp(NextResponse.next(), BRAND_BOOK_CSP)
  }

  // Skip age gate for: age-gate pages, partner portal, brand book, privacy policy
  const ageGateExempt =
    pathname.startsWith('/age-gate') ||
    pathname.startsWith('/partners') ||
    pathname.startsWith('/brand-book') ||
    pathname.startsWith('/privacy')

  if (!ageGateExempt && request.cookies.get('dorst-age-verified')?.value !== '1') {
    // Redirect to age gate, preserving the original URL as a return path
    const gateUrl = new URL('/age-gate', request.url)
    gateUrl.searchParams.set('return', pathname)
    const response = NextResponse.redirect(gateUrl)
    // Prevent Next from caching this redirect for Link prefetch / soft nav
    // (otherwise Yes → router.push reuses a stale redirect after the cookie is set).
    response.headers.set('x-middleware-cache', 'no-cache')
    response.headers.set('Cache-Control', 'no-store')
    return response
  }

  // A fresh nonce per request. Next.js reads it from the request's CSP header while
  // rendering; the browser enforces the same policy from the response header.
  const nonce = btoa(crypto.randomUUID())
  const csp = pageCsp(nonce, request.nextUrl.protocol === 'https:')
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set(CSP_HEADER, csp)
  return withCsp(NextResponse.next({ request: { headers: requestHeaders } }), csp)
}

export const config = {
  matcher: [
    {
      /*
       * Match all paths except static files and _next internals. The pathname checks in
       * the function body handle the remaining exclusions.
       */
      source: '/((?!_next/static|_next/image|favicon.ico).*)',
      /*
       * Skip prefetch requests (<Link> prefetches), as in Next.js's CSP guide: they would
       * each cost a server render and their response is not what the browser executes.
       * The navigation that follows is not a prefetch, so it still gets the age gate
       * and a nonce policy.
       */
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
}
