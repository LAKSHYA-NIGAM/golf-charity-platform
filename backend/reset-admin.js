// Sets the admin password from ADMIN_PASSWORD, which also ends the admin's sessions.
require('dotenv').config()
const bcrypt = require('bcryptjs')
const { supabase, isConfigured } = require('./config/supabase')

async function main() {
  const password = process.env.ADMIN_PASSWORD || ''
  if (!isConfigured) throw new Error('Supabase is not configured')
  if (password.length < 12) throw new Error('ADMIN_PASSWORD must have at least 12 characters')
  if (Buffer.byteLength(password) > 72) throw new Error('ADMIN_PASSWORD must have at most 72 bytes, the limit of bcrypt')

  const { data, error } = await supabase
    .from('users')
    .update({ password_hash: await bcrypt.hash(password, 12) })
    .eq('email', 'admin@greenheart.io')
    .select('id')
  if (error) throw new Error(error.message)
  if (data.length === 0) throw new Error('No admin account found')
  console.log('Admin password updated')
}

module.exports.done = main().catch((err) => {
  console.error(err.message)
  process.exit(1)
})
