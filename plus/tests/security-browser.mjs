// Run against a built renderer with a fresh, explicitly isolated test state.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { once } from 'node:events'
const { chromium } = await import(process.env.PLAYWRIGHT_CORE_PATH ? pathToFileURL(process.env.PLAYWRIGHT_CORE_PATH).href : 'playwright-core')
const root = process.env.AUDIT_FIXTURE_DIR
if (!root || process.env.DB_PATH !== join(root, 'db') || process.env.PLUS_SECURITY_DIR !== join(root, 'security') || process.env.HOST !== '127.0.0.1' || process.env.CAPTCHA_TYPE !== 'none') throw new Error('Isolated fixture required')
const { createApp } = await import('../../src/app/server/server.js')
const app = await createApp()
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const base = origin + (process.env.BASE_PATH || '')
const headers = { origin }
const settings = base + '/api/plus/security-settings'
let browser
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  const admin = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 900 } })
  await admin.goto(base + '/')
  await admin.locator('input[name=password]').fill(process.env.SERVER_PASS)
  await admin.getByRole('button', { name: /^(Sign in|登录)$/ }).click()
  await admin.waitForFunction(() => window.store?.configLoaded && window.store?.logined, {}, { timeout: 20000 })
  await admin.locator('.plus-login-security-icon').click()
  await admin.getByRole('heading', { name: /^(Login security|登录安全)$/i }).waitFor()
  const ipSwitch = admin.getByRole('switch', { name: /^(IP temporary ban|单 IP 临时封禁)$/ })
  await ipSwitch.click()
  await admin.getByRole('spinbutton', { name: /^(IP temporary ban|单 IP 临时封禁).*?(Failure limit|错误次数)$/ }).fill('2')
  await admin.getByRole('button', { name: /^(Save settings|保存设置)$/ }).click()
  await admin.getByText(/Saved and active|保存成功，配置已生效/).waitFor()
  let snapshot = await (await admin.request.get(settings)).json()
  assert.equal(snapshot.policy.ENABLE_LOGIN_IP_BAN, '1')
  assert.equal(snapshot.policy.LOGIN_IP_FAILURE_LIMIT, '2')
  assert.equal(snapshot.restartRequired, false)
  console.log('BROWSER native security settings and immediate IP guard save PASS')
  const visitor = await browser.newPage({ locale: 'en-US' })
  await visitor.goto(base + '/')
  const password = visitor.locator('input[name=password]')
  const submit = visitor.getByRole('button', { name: /^(Sign in|登录)$/ })
  for (let i = 0; i < 2; i++) {
    await password.fill('fixture-wrong-password')
    const result = visitor.waitForResponse(r => r.url() === base + '/api/login' && r.request().method() === 'POST')
    await submit.click()
    assert.equal((await result).status(), 401)
  }
  await password.fill(process.env.SERVER_PASS)
  const denied = visitor.waitForResponse(r => r.url() === base + '/api/login' && r.request().method() === 'POST')
  await submit.click()
  const response = await denied
  assert.equal(response.status(), 429)
  assert.equal((await response.json()).error, 'ip-login-banned')
  await visitor.getByText(/Retry in \d+ seconds|请等待 \d+ 秒再试/).waitFor()
  assert.equal(await submit.isDisabled(), true)
  assert.equal((await admin.request.get(base + '/api/get-constants')).status(), 200)
  await admin.getByRole('button', { name: /^(Recent security audit|近期安全审计)$/ }).click()
  await admin.getByText(/login-ip-ban/).waitFor()
  console.log('BROWSER IP ban, countdown, audit and existing session PASS')
  // Restore policy, then test a real local ALTCHA from the native settings UI.
  assert.equal((await admin.request.put(settings, { headers, data: { revision: snapshot.revision, patch: { ENABLE_LOGIN_IP_BAN: '0', CAPTCHA_TYPE: 'altcha' } } })).status(), 200)
  await admin.getByRole('button', { name: /^(Reload|刷新)$/ }).click()
  await admin.getByRole('button', { name: /^(Test saved CAPTCHA|测试已保存验证码)$/ }).click()
  const widget = admin.locator('altcha-widget')
  await widget.getByRole('checkbox').click({ timeout: 15000 })
  const verify = admin.getByRole('button', { name: /^(Verify provider response|测试服务端验证)$/ })
  await verify.click({ timeout: 20000 })
  await admin.getByText(/Provider server verified the CAPTCHA|提供商服务端验证通过/).waitFor()
  snapshot = await (await admin.request.get(settings)).json()
  assert.equal(snapshot.policy.CAPTCHA_TYPE, 'altcha')
  const fresh = await browser.newPage({ locale: 'en-US' })
  await fresh.goto(base + '/')
  await fresh.locator('input[name=password]').fill(process.env.SERVER_PASS)
  await fresh.locator('altcha-widget').getByRole('checkbox').click({ timeout: 15000 })
  await fresh.getByRole('button', { name: /^(Sign in|登录)$/ }).click({ timeout: 20000 })
  await fresh.waitForFunction(() => window.store?.configLoaded && window.store?.logined, {}, { timeout: 20000 })
  console.log('BROWSER independent CAPTCHA test and real ALTCHA login PASS')
  await admin.locator('.plus-user-management-icon').click()
  await admin.getByText(/^(User management|用户管理)$/i).first().waitFor()
  console.log('BROWSER native user management navigation PASS')
} finally {
  await browser?.close()
  server.close()
}
