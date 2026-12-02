// lib/feedback/goblin.ts
// Server side of the pr-goblin feedback widget on the partner portal: config,
// the short-lived feedback session, the trusted-reporter proof, and the checks
// /api/feedback makes before handing a report to pr-goblin's intake
// (vendor/pr-goblin).
//
// Who can report: signed-in B2B partners only. The partner's ERP bearer token
// lives in sessionStorage and the widget cannot send it, so the portal trades
// it once for a signed HttpOnly cookie (POST /api/feedback/session, which
// checks the token against the ERP's /api/partner/me), and the widget's report
// rides on that cookie.
//
// This repo is PUBLIC, and so are its issues. A report therefore names the
// partner only by an opaque id (`partner:<ERP client id>`), and never carries a
// screenshot, captured console/network logs or the referrer. What the partner
// types is published with emails, phone numbers, company numbers and tokens masked.
//
// What the partner types is also what the coding agent reads. A report is therefore
// filed `untrusted` (held for a person) unless PR_GOBLIN_AUTO_TRUST=1.
//
// Plain TypeScript with no path aliases, so `node --test` can load it directly.

import { createHmac, timingSafeEqual } from "node:crypto"

export const DEFAULT_GOBLIN_REPO = "Rumi-Shamz/dorst-web"
/** Reports carry no screenshot, so a few hundred KB is plenty. */
export const MAX_REPORT_BYTES = 256 * 1024
export const SESSION_COOKIE = "dorst_feedback"
export const SESSION_COOKIE_PATH = "/api/feedback"
export const SESSION_TTL_SECONDS = 60 * 60

export interface GoblinConfig {
  githubToken: string
  githubRepo: string
  trustSecret: string
  erpBase: string
  /**
   * false (default): partner reports are filed `untrusted` and wait for a person to
   * read them and remove that label before the coding agent may work on them.
   * true (PR_GOBLIN_AUTO_TRUST=1): partner bug reports go straight to the agent.
   */
  autoTrust: boolean
}

/**
 * null when the feature is not configured: the session route answers
 * `{ enabled: false }` (so the widget never mounts) and the report route 503.
 */
export function goblinConfig(env: Record<string, string | undefined> = process.env): GoblinConfig | null {
  const githubToken = env.PR_GOBLIN_GITHUB_TOKEN?.trim()
  const trustSecret = env.PR_GOBLIN_TRUST_SECRET?.trim()
  const erpBase = env.NEXT_PUBLIC_ERP_API_URL?.trim().replace(/\/$/, "")
  if (!githubToken || !trustSecret || !erpBase) return null
  return {
    githubToken,
    trustSecret,
    erpBase,
    githubRepo: env.PR_GOBLIN_GITHUB_REPO?.trim() || DEFAULT_GOBLIN_REPO,
    autoTrust: env.PR_GOBLIN_AUTO_TRUST?.trim() === "1",
  }
}

const CLIENT_ID = /^[0-9A-Za-z-]{8,64}$/

export function isClientId(value: unknown): value is string {
  return typeof value === "string" && CLIENT_ID.test(value)
}

/** Same wire format as pr-goblin's signReporter: hex HMAC-SHA256 of the login. */
export function signLogin(login: string, secret: string): string {
  return createHmac("sha256", secret).update(login).digest("hex")
}

export interface Reporter {
  name: null
  login: string
  /** null: pr-goblin files the report as `untrusted`, held until a person approves it. */
  proof: string | null
}

/**
 * The partner as they appear on the (public) issue: an opaque ERP client id, no company name.
 *
 * What a partner types becomes instructions for a coding agent that holds a repository
 * token, so by default the report is NOT signed and a person must read it first. Pass
 * `trusted` (PR_GOBLIN_AUTO_TRUST=1) only if every partner account is trusted that far.
 */
export function reporterFor(clientId: string, secret: string, trusted = false): Reporter {
  const login = `partner:${clientId}`
  return { name: null, login, proof: trusted ? signLogin(login, secret) : null }
}

// ── Feedback session cookie ─────────────────────────────────────────────────
// `<base64url {"c":clientId,"e":expiry}>.<hex HMAC>`. The HMAC input is
// prefixed, so a session value can never double as a reporter proof.

function sessionMac(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(`dorst-feedback-session:${payload}`).digest("hex")
}

export function mintSession(clientId: string, secret: string, nowSeconds = Math.floor(Date.now() / 1000)): string {
  const payload = Buffer.from(JSON.stringify({ c: clientId, e: nowSeconds + SESSION_TTL_SECONDS })).toString("base64url")
  return `${payload}.${sessionMac(payload, secret)}`
}

/** The client id the cookie was minted for, or null if it is missing, forged or expired. */
export function readSession(
  value: string | null | undefined,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): string | null {
  if (!value) return null
  const dot = value.indexOf(".")
  if (dot <= 0) return null
  const payload = value.slice(0, dot)
  const mac = Buffer.from(value.slice(dot + 1), "hex")
  const expected = Buffer.from(sessionMac(payload, secret), "hex")
  if (mac.length !== expected.length || !timingSafeEqual(mac, expected)) return null
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { c?: unknown; e?: unknown }
    if (!isClientId(data.c) || typeof data.e !== "number" || data.e <= nowSeconds) return null
    return data.c
  } catch {
    return null
  }
}

export function sessionCookie(value: string, secure: boolean): string {
  return [
    `${SESSION_COOKIE}=${value}`,
    `Path=${SESSION_COOKIE_PATH}`,
    `Max-Age=${SESSION_TTL_SECONDS}`,
    "HttpOnly",
    "SameSite=Strict",
    ...(secure ? ["Secure"] : []),
  ].join("; ")
}

export function clearedSessionCookie(secure: boolean): string {
  return [`${SESSION_COOKIE}=`, `Path=${SESSION_COOKIE_PATH}`, "Max-Age=0", "HttpOnly", "SameSite=Strict", ...(secure ? ["Secure"] : [])].join("; ")
}

// ── Partner check against the ERP ───────────────────────────────────────────

/**
 * The ERP client id behind a partner bearer token, via the ERP's own partner
 * auth (Supabase session + partner_portal_enabled client). null when the ERP
 * says no or cannot be reached.
 */
export async function partnerClientId(erpBase: string, bearer: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  try {
    const res = await fetchImpl(`${erpBase}/api/partner/me`, {
      headers: { Authorization: `Bearer ${bearer}`, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) return null
    const me = (await res.json()) as { id?: unknown }
    return isClientId(me.id) ? me.id : null
  } catch {
    return null
  }
}

// ── Report checks ───────────────────────────────────────────────────────────

export type PreparedReport =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; status: number; code: string; message: string }

// What a partner types is published on a public issue. These patterns take out the
// things most likely to identify a person or open an account. They are a safety net,
// not a guarantee: free text can still say anything.
const REDACTIONS: Array<[RegExp, string]> = [
  // Sign-in tokens (JWT, GitHub tokens) pasted from a console or an address bar.
  [/\b(?:eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, "[token]"],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, "[email]"],
  // International phone numbers written with separators (+359 88 123 4567).
  [/(?:\+|\b00)\d[\d ()-]{7,}\d/g, "[phone]"],
  // ЕИК (9 or 13 digits), VAT numbers and phone numbers written as one run of digits.
  [/\b(?:BG)?\d{9,13}\b/g, "[number]"],
]

export function redactPersonalData(text: string): string {
  return REDACTIONS.reduce((out, [pattern, label]) => out.replace(pattern, label), text)
}

/** The fields of a report that hold what the partner typed. */
const FREE_TEXT_FIELDS = ["description", "expectedBehavior", "stepsToReproduce", "problemStatement", "bugCategory"] as const

/** Page address without its query string or fragment (they can carry ЕИК or tokens). */
function pageAddress(url: unknown): unknown {
  if (typeof url !== "string") return url
  try {
    const parsed = new URL(url)
    return parsed.origin + parsed.pathname
  } catch {
    return url.split(/[?#]/)[0]
  }
}

/**
 * Parses a raw report and makes it safe for a public issue: the reporter is
 * always the session's partner (set here, never trusted from the page), the
 * screenshot, captured logs and referrer are dropped, the page address loses its
 * query string, and emails, phone numbers, company numbers and tokens are masked
 * in what the partner typed.
 */
export function prepareReport(raw: string, reporter: Reporter): PreparedReport {
  if (raw.length > MAX_REPORT_BYTES) {
    return { ok: false, status: 413, code: "TOO_LARGE", message: "Report is too large" }
  }
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return { ok: false, status: 400, code: "INVALID_JSON", message: "Invalid JSON body" }
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, code: "INVALID_BODY", message: "Invalid report" }
  }
  const report = { ...(body as Record<string, unknown>) }
  for (const key of FREE_TEXT_FIELDS) {
    const value = report[key]
    if (typeof value === "string") report[key] = redactPersonalData(value)
  }
  const context =
    report.context && typeof report.context === "object" && !Array.isArray(report.context)
      ? {
          ...(report.context as Record<string, unknown>),
          url: pageAddress((report.context as Record<string, unknown>).url),
          logs: [],
          referrer: null,
        }
      : report.context
  return { ok: true, body: { ...report, context, user: reporter, screenshot: null } }
}

// ── Per-partner rate limit ──────────────────────────────────────────────────
// Best effort: in memory, per server instance. Reports already need a valid
// partner session, so this only stops a runaway loop or an over-eager partner.

const WINDOW_MS = 10 * 60 * 1000
const MAX_PER_WINDOW = 5
const MAX_TRACKED_PARTNERS = 1000
const recent = new Map<string, number[]>()

/** Forget partners whose reports have all aged out of the window. */
function pruneExpired(nowMs: number): void {
  for (const [id, times] of recent) {
    if (times.every((t) => nowMs - t >= WINDOW_MS)) recent.delete(id)
  }
}

export function allowReport(clientId: string, nowMs = Date.now()): boolean {
  const kept = (recent.get(clientId) ?? []).filter((t) => nowMs - t < WINDOW_MS)
  if (kept.length >= MAX_PER_WINDOW) {
    recent.set(clientId, kept)
    return false
  }
  if (!recent.has(clientId) && recent.size >= MAX_TRACKED_PARTNERS) {
    pruneExpired(nowMs)
    // Still full of partners inside their window: turn the newcomer away for now. The
    // map is never emptied to make room, which would hand everyone a fresh allowance.
    if (recent.size >= MAX_TRACKED_PARTNERS) return false
  }
  kept.push(nowMs)
  recent.set(clientId, kept)
  return true
}
