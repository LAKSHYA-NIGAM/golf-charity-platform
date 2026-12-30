// Sets the admin password. Usage: ADMIN_PASSWORD='...' node reset-admin.js
require('dotenv').config()
const bcrypt = require('bcryptjs')
const { supabase, isConfigured } = require('./config/supabase')

async function main() {
  const password = process.env.ADMIN_PASSWORD || ''
  if (!isConfigured) throw new Error('Supabase is not configured')
  if (password.length < 12) throw new Error('ADMIN_PASSWORD must have at least 12 characters')

  const { data, error } = await supabase
    .from('users')
    .update({ password_hash: await bcrypt.hash(password, 12) })
    .eq('email', 'admin@greenheart.io')
    .select('id')
  if (error) throw new Error(error.message)
  if (data.length === 0) throw new Error('No admin account found')
  console.log('Admin password updated')
}

main().catch((err) => {
  console.error(err.message)
  process.exit(1)
})
