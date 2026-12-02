// B2C checkout contract: what /api/b2c/orders lets the shop page see of the ERP's reply.
// Run: node --test tests/   (Node 22.18+ loads the .ts file directly)

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { UPSTREAM_UNAVAILABLE, shapeUpstreamReply } from '../lib/b2c-order-reply.ts'

describe('shapeUpstreamReply', () => {
  it('passes a valid 201 through with only the fields the checkout uses', () => {
    const raw = JSON.stringify({
      order_id: 'a1b2',
      order_number: 'B2C-0001',
      confirmation_email_sent: true,
      nra_store_reg_number: '1234',
      internal_note: 'must not leak',
      debug: { stack: 'must not leak' },
    })
    const out = shapeUpstreamReply(201, raw)
    assert.equal(out.status, 201)
    assert.deepEqual(out.body, {
      order_id: 'a1b2',
      order_number: 'B2C-0001',
      confirmation_email_sent: true,
      nra_store_reg_number: '1234',
    })
    assert.equal(out.retryAfter, null)
  })

  it('accepts an order_id alone', () => {
    const out = shapeUpstreamReply(200, JSON.stringify({ order_id: 42 }))
    assert.equal(out.status, 200)
    assert.equal(out.body.order_id, '42')
    assert.equal(out.body.order_number, null)
  })

  for (const [label, raw] of [
    ['an empty object', '{}'],
    ['an empty order number', JSON.stringify({ order_number: '' })],
    ['a non-string order number', JSON.stringify({ order_number: { n: 1 } })],
    ['an array', '[]'],
    ['a non-JSON body', '<html>ok</html>'],
    ['an empty body', ''],
  ]) {
    it(`turns a 2xx with ${label} into a generic 502`, () => {
      const out = shapeUpstreamReply(200, raw)
      assert.equal(out.status, 502)
      assert.deepEqual(out.body, UPSTREAM_UNAVAILABLE)
    })
  }

  it('keeps a 429 and forwards Retry-After as whole seconds', () => {
    const raw = JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Too many orders' } })
    const out = shapeUpstreamReply(429, raw, '30')
    assert.equal(out.status, 429)
    assert.deepEqual(out.body, { error: { code: 'RATE_LIMITED', message: 'Too many orders' } })
    assert.equal(out.retryAfter, '30')
  })

  it('drops a Retry-After that is not a small whole number', () => {
    const raw = JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'x' } })
    for (const bad of ['Wed, 21 Oct 2026 07:28:00 GMT', '-1', '1.5', '123456', '']) {
      assert.equal(shapeUpstreamReply(429, raw, bad).retryAfter, null, bad)
    }
    assert.equal(shapeUpstreamReply(429, raw, null).retryAfter, null)
  })

  it('passes a 4xx validation error through, trimmed', () => {
    const raw = JSON.stringify({
      error: { code: 'VALIDATION_ERROR', message: 'm'.repeat(500), details: ['secret'] },
    })
    const out = shapeUpstreamReply(400, raw)
    assert.equal(out.status, 400)
    assert.equal(out.body.error.code, 'VALIDATION_ERROR')
    assert.equal(out.body.error.message.length, 200)
    assert.equal('details' in out.body.error, false)
  })

  it('turns a non-JSON 5xx into a generic 502 without echoing the body', () => {
    const out = shapeUpstreamReply(503, 'upstream connect error: customer@example.test')
    assert.equal(out.status, 502)
    assert.deepEqual(out.body, UPSTREAM_UNAVAILABLE)
    assert.equal(JSON.stringify(out.body).includes('customer'), false)
  })

  it('turns a JSON 5xx into a generic 502', () => {
    const out = shapeUpstreamReply(500, JSON.stringify({ error: { code: 'DB', message: 'relation x' } }))
    assert.equal(out.status, 502)
    assert.deepEqual(out.body, UPSTREAM_UNAVAILABLE)
  })
})
