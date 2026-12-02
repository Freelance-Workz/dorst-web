// What the shop page may see of the ERP's reply to a B2C order. Plain TypeScript with
// no imports, so node --test can load it directly (see tests/b2c-order-reply.test.mjs).

const MAX_ERROR_MESSAGE = 200

export const UPSTREAM_UNAVAILABLE = {
  error: {
    code: 'UPSTREAM',
    message: 'Order service is temporarily unavailable. Please try again later.',
  },
}

export type ShapedReply = {
  status: number
  body: unknown
  /** Whole seconds, only when the ERP sent a small whole number. */
  retryAfter: string | null
}

function field(value: unknown, max = 100): string | null {
  if (typeof value === 'string') return value.slice(0, max)
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

/**
 * Only the fields the checkout uses are copied, so anything else the ERP ever adds
 * (validation details, internal errors, stack traces, new fields) stays on the server.
 *
 * A 2xx counts as a placed order only when it carries an order_number or order_id.
 * Anything else (an empty 200, an HTML page from a proxy, a changed contract) becomes a
 * generic 502, so the shopper is never told an order went through when it did not.
 */
export function shapeUpstreamReply(
  status: number,
  raw: string,
  retryAfterHeader: string | null = null
): ShapedReply {
  const retryAfter = /^\d{1,5}$/.test(retryAfterHeader ?? '') ? retryAfterHeader : null

  let parsed: unknown = null
  try {
    parsed = JSON.parse(raw)
  } catch {
    // not JSON: treated as an upstream failure below
  }
  const reply =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null

  if (reply && status >= 200 && status < 300) {
    const orderId = field(reply.order_id)
    const orderNumber = field(reply.order_number)
    if (orderId || orderNumber) {
      return {
        status,
        body: {
          order_id: orderId,
          order_number: orderNumber,
          confirmation_email_sent: reply.confirmation_email_sent === true,
          nra_store_reg_number: field(reply.nra_store_reg_number),
        },
        retryAfter,
      }
    }
  }

  const error =
    reply && reply.error && typeof reply.error === 'object'
      ? (reply.error as Record<string, unknown>)
      : null
  if (error && status >= 400 && status < 500) {
    return {
      status,
      body: {
        error: {
          code: field(error.code, 60) ?? 'ERROR',
          message: field(error.message, MAX_ERROR_MESSAGE) ?? 'The order could not be placed',
        },
      },
      retryAfter,
    }
  }

  return { status: 502, body: UPSTREAM_UNAVAILABLE, retryAfter }
}
