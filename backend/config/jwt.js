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

module.exports = { getJwtSecret }
