const crypto = require('crypto')

// Values that have been published in this repository, so anyone could sign tokens with them.
const PUBLISHED = [
  'dev-secret-change-in-production',
  'replace-with-a-long-random-secret-at-least-64-chars',
  'any-long-random-string-here',
]

function getJwtSecret() {
  const secret = process.env.JWT_SECRET
  if (!secret || PUBLISHED.includes(secret)) {
    throw new Error('JWT_SECRET must be set to a private random value')
  }
  return secret
}

/**
 * Goes into each token and is compared on every request. It depends on the stored
 * password hash, so changing the password ends all of that user's sessions.
 */
function sessionKey(passwordHash) {
  return crypto.createHmac('sha256', getJwtSecret()).update(passwordHash).digest('base64url')
}

module.exports = { getJwtSecret, sessionKey }
