const jwt = require('jsonwebtoken')
const { supabase } = require('../config/supabase')
const { getJwtSecret, sessionKey } = require('../config/jwt')

/**
 * Verify JWT and attach user to request
 */
async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers['authorization']
    if (!authHeader?.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'No token provided' })
    }

    const token = authHeader.slice(7)
    const decoded = jwt.verify(token, getJwtSecret())

    // Fetch fresh user data from DB
    const { data, error } = await supabase
      .from('users')
      .select('id, email, full_name, role, subscription_status, plan, charity_id, phone, stripe_customer_id, password_hash')
      .eq('id', decoded.userId)
      .single()

    if (error || !data || decoded.key !== sessionKey(data.password_hash)) {
      return res.status(401).json({ message: 'User not found or token invalid' })
    }

    const { password_hash, ...user } = data
    req.user = user
    next()
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ message: 'Token expired' })
    }
    return res.status(401).json({ message: 'Invalid token' })
  }
}

/**
 * Require admin role
 */
function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ message: 'Admin access required' })
  }
  next()
}

/**
 * Require active subscription
 */
function requireActiveSubscription(req, res, next) {
  if (req.user?.subscription_status !== 'active') {
    return res.status(403).json({
      message: 'Active subscription required',
      subscription_status: req.user?.subscription_status,
    })
  }
  next()
}

module.exports = { authenticate, requireAdmin, requireActiveSubscription }
