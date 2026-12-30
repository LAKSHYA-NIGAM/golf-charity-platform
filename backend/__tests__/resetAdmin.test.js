const bcrypt = require('bcryptjs')

/** Runs the script with a fake database and returns what it stored and printed. */
async function run(password, { rows = [{ id: 'admin' }] } = {}) {
  jest.resetModules()
  const stored = []
  const output = []
  const query = {
    update: (values) => { stored.push(values); return query },
    eq: (column, value) => { query.filter = { column, value }; return query },
    select: async () => ({ data: rows, error: null }),
  }
  jest.doMock('../config/supabase', () => ({ isConfigured: true, supabase: { from: () => query } }))
  jest.spyOn(console, 'log').mockImplementation((line) => output.push(String(line)))
  jest.spyOn(console, 'error').mockImplementation((line) => output.push(String(line)))
  const exit = jest.spyOn(process, 'exit').mockImplementation(() => {})
  process.env.ADMIN_PASSWORD = password
  await require('../reset-admin').done
  return { stored, output: output.join('\n'), filter: query.filter, failed: exit.mock.calls.length > 0 }
}

afterEach(() => {
  delete process.env.ADMIN_PASSWORD
  jest.restoreAllMocks()
})

test('stores a hash of the given password for the admin only, and prints neither', async () => {
  const result = await run('a-long-new-password')
  expect(result.failed).toBe(false)
  expect(result.filter).toEqual({ column: 'email', value: 'admin@greenheart.io' })
  expect(bcrypt.compareSync('a-long-new-password', result.stored[0].password_hash)).toBe(true)
  expect(bcrypt.compareSync('admin123', result.stored[0].password_hash)).toBe(false)
  expect(result.output).toBe('Admin password updated')
})

test.each([[''], ['admin123'], ['x'.repeat(73)]])('refuses the password "%s" and stores nothing', async (password) => {
  const result = await run(password)
  expect(result.failed).toBe(true)
  expect(result.stored).toEqual([])
})

test('fails if there is no admin account', async () => {
  expect((await run('a-long-new-password', { rows: [] })).failed).toBe(true)
})
