/**
 * Runs the real server in live mode with Supabase replaced by a recorder.
 * Stripe signatures are generated and checked locally; nothing leaves this machine.
 */
const http = require('http')
const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')

const WEBHOOK_SECRET = 'whsec_test'
const user = { id: 'u1', stripe_customer_id: 'cus_1', email: 'a@example.com', full_name: 'A', role: 'admin', password_hash: bcrypt.hashSync('old-password', 4) }
let updates

function fakeSupabase() {
  const from = (table) => {
    let columns = ''
    const pick = (row) => columns === '*' ? row : Object.fromEntries(Object.entries(row).filter(([k]) => columns.includes(k)))
    const query = {
      select: (list) => { columns = list; return query },
      eq: () => query,
      single: async () => ({ data: table === 'users' ? pick(user) : null, error: null }),
      update: (values) => { updates.push({ table, values }); return query },
    }
    return query
  }
  return { from, rpc: async () => ({}) }
}

async function start(env) {
  jest.resetModules()
  jest.doMock('../config/supabase', () => ({ isConfigured: true, supabase: fakeSupabase() }))
  jest.doMock('../services/email', () => new Proxy({}, { get: () => async () => {} }))
  updates = []
  Object.assign(process.env, { STRIPE_SECRET_KEY: 'sk_test_x', ...env })
  const server = http.createServer(require('../server'))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { server, url: `http://127.0.0.1:${server.address().port}` }
}

const event = JSON.stringify({
  id: 'evt_1',
  object: 'event',
  type: 'checkout.session.completed',
  data: { object: { metadata: { userId: 'u1', plan: 'yearly' }, subscription: 'sub_1' } },
})

const sign = (payload, secret) =>
  require('stripe')('sk_test_x').webhooks.generateTestHeaderString({ payload, secret })

const login = (url, password) => fetch(`${url}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: user.email, password }),
})

const me = (url, token) => fetch(`${url}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } })

const post = (url, body, signature) => fetch(`${url}/api/webhooks/stripe`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(signature && { 'stripe-signature': signature }) },
  body,
})

describe('live mode', () => {
  const savedEnv = { ...process.env }
  let running

  beforeEach(() => {
    for (const level of ['log', 'warn', 'error']) jest.spyOn(console, level).mockImplementation(() => {})
  })

  afterEach(async () => {
    if (running) {
      running.server.closeAllConnections()
      await new Promise((resolve) => running.server.close(resolve))
    }
    running = null
    process.env = { ...savedEnv }
    jest.restoreAllMocks()
  })

  test('a signed Stripe event activates the subscription', async () => {
    running = await start({ JWT_SECRET: 'test-only', STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET })
    const res = await post(running.url, event, sign(event, WEBHOOK_SECRET))
    expect(res.status).toBe(200)
    expect(updates[0].values).toMatchObject({ subscription_status: 'active', plan: 'yearly' })
  })

  test('forged and unsigned events change nothing', async () => {
    running = await start({ JWT_SECRET: 'test-only', STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET })
    expect((await post(running.url, event, sign(event, 'whsec_other'))).status).toBe(400)
    expect((await post(running.url, event)).status).toBe(400)
    expect(updates).toEqual([])
  })

  test('without a webhook secret, events are refused rather than trusted', async () => {
    running = await start({ JWT_SECRET: 'test-only', STRIPE_WEBHOOK_SECRET: '' })
    expect((await post(running.url, event)).status).toBe(500)
    expect(updates).toEqual([])
  })

  test('other routes still receive parsed JSON', async () => {
    running = await start({ JWT_SECRET: 'test-only', STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET })
    const res = await fetch(`${running.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email', password: 'x' }),
    })
    expect(res.status).toBe(400)
    expect((await res.json()).message).toBe('Invalid credentials format')
  })

  test('the billing portal opens for the stored Stripe customer', async () => {
    running = await start({ JWT_SECRET: 'test-only' })
    const { stripe } = require('../config/stripe')
    const create = jest.spyOn(stripe.billingPortal.sessions, 'create').mockResolvedValue({ url: 'https://portal' })
    const { token } = await (await login(running.url, 'old-password')).json()
    const res = await fetch(`${running.url}/api/subscriptions/portal`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    })
    expect(res.status).toBe(200)
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ customer: 'cus_1' }))
  })

  test('tokens signed with the published fallback secret are refused', async () => {
    running = await start({ JWT_SECRET: 'test-only' })
    const { token } = await (await login(running.url, 'old-password')).json()
    const { iat, exp, ...claims } = jwt.decode(token)
    expect((await me(running.url, jwt.sign(claims, 'dev-secret-change-in-production'))).status).toBe(401)
    expect((await me(running.url, jwt.sign(claims, 'test-only'))).status).toBe(200)
  })

  test('changing the password ends every earlier session', async () => {
    running = await start({ JWT_SECRET: 'test-only' })
    const { token } = await (await login(running.url, 'old-password')).json()
    expect((await me(running.url, token)).status).toBe(200)

    const previous = user.password_hash
    user.password_hash = bcrypt.hashSync('new-password', 4)
    try {
      expect((await me(running.url, token)).status).toBe(401)
      expect((await login(running.url, 'old-password')).status).toBe(401)
      const fresh = await (await login(running.url, 'new-password')).json()
      expect((await me(running.url, fresh.token)).status).toBe(200)
    } finally {
      user.password_hash = previous
    }
  })

  test('tokens issued before this check existed are refused', async () => {
    running = await start({ JWT_SECRET: 'test-only' })
    expect((await me(running.url, jwt.sign({ userId: 'u1' }, 'test-only'))).status).toBe(401)
  })

  test('the password hash and session claim never leave the server', async () => {
    running = await start({ JWT_SECRET: 'test-only' })
    const body = await (await login(running.url, 'old-password')).json()
    const profile = await (await me(running.url, body.token)).text()
    expect(JSON.stringify(body.user) + profile).not.toContain('password')
    expect(JSON.stringify(jwt.decode(body.token))).not.toContain(user.password_hash)
  })

  test.each(['', 'dev-secret-change-in-production', 'replace-with-a-long-random-secret-at-least-64-chars'])(
    'the server does not start with JWT_SECRET "%s"', async (secret) => {
      await expect(start({ JWT_SECRET: secret })).rejects.toThrow(/JWT_SECRET/)
    })
})
