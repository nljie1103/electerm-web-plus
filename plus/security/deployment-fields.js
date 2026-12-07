// The dashboard is not an environment editor: only documented, explicitly
// allowlisted host parameters are reported. Secrets and private paths are never
// returned; changing the host trust boundary requires deployment access.
const publicFields = {
  HOST: '127.0.0.1',
  PORT: '5577',
  BASE_PATH: '',
  PUBLIC_ORIGIN: '',
  ENABLE_AUTH: '',
  DISABLE_LOCAL_TERMINAL: '',
  PLUS_LOGIN_IP_SOURCE: 'disabled',
  PLUS_BOOKMARK_ENCRYPTION: '0',
  PLUS_CAPTCHA_TEST_ORIGIN: ''
}
const privateFields = ['SERVER_PASS', 'SERVER_USER', 'DB_PATH', 'PLUS_SECURITY_DIR', 'PLUS_SECURITY_RECOVERY', 'PLUS_TRUSTED_PROXY_IPS', 'PLUS_KNOWN_HOSTS_PATH', 'TIANAI_URL', 'TIANAI_TOKEN']
export function deploymentFieldStatus (env = {}) {
  const status = {}
  for (const [key, fallback] of Object.entries(publicFields)) status[key] = { value: String(env[key] ?? fallback), hostOnly: true }
  for (const key of privateFields) status[key] = { configured: typeof env[key] === 'string' && env[key].trim() !== '', hostOnly: true }
  return status
}
