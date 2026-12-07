import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { createTianai } from '../captcha/tianai.js'
import { tianaiTypes } from '../captcha/tianai-policy.js'

const jar = fileURLToPath(new URL('./target/tianai-service-1.0.0.jar', import.meta.url))
const binary = process.platform === 'win32' ? 'java.exe' : 'java'
let java
function findJava () {
  if (java) return java
  for (const cmd of [process.env.JAVA_HOME && join(process.env.JAVA_HOME, 'bin', binary), binary].filter(Boolean)) {
    const result = spawnSync(cmd, ['-version'], { encoding: 'utf8', timeout: 5000, windowsHide: true })
    const version = /version "(\d+)/.exec((result.stderr || '') + (result.stdout || ''))
    if (result.status === 0 && Number(version?.[1]) >= 21) return (java = cmd)
  }
}
export function createManagedTianai () {
  let child, adapter, starting, lastFailure = 0, closed = false
  const stop = () => {
    closed = true
    adapter = null
    if (child) {
      child.stdin.end()
      child.kill()
      child = null
    }
  }
  async function ensure () {
    if (closed) throw new Error('Tianai stopped')
    if (adapter && child?.exitCode === null && !child.killed) return adapter
    if (starting) return starting
    if (Date.now() - lastFailure < 5000) throw new Error('Tianai startup cooling down')
    starting = (async () => {
      const command = findJava()
      if (!command || !existsSync(jar)) throw new Error('Built-in Tianai runtime is missing')
      const token = randomBytes(32).toString('hex')
      const proc = spawn(command, ['-Djava.awt.headless=true', '-Xmx192m', '-XX:ActiveProcessorCount=2', '-jar', jar], {
        env: { ...Object.fromEntries(['PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'WINDIR', 'USERPROFILE'].filter(k => process.env[k]).map(k => [k, process.env[k]])), TIANAI_TOKEN: token, TIANAI_BIND: '127.0.0.1', TIANAI_PORT: '0', TIANAI_MANAGED: '1' },
        stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
      })
      child = proc
      proc.stdin.on('error', () => {})
      proc.stderr.resume()
      proc.on('error', () => {})
      proc.on('exit', () => { if (child === proc) { child = null; adapter = null; lastFailure = Date.now() } })
      const port = await new Promise((resolve, reject) => {
        let buffer = ''
        const timer = setTimeout(() => finish(new Error('Tianai startup timeout')), 15000)
        function finish (error, value) {
          clearTimeout(timer)
          proc.stdout.off('data', read)
          proc.off('exit', exited)
          proc.off('error', finish)
          if (error) reject(error)
          else resolve(value)
        }
        function exited () { finish(new Error('Tianai child exited')) }
        function read (chunk) {
          buffer = (buffer + chunk).slice(-4096)
          const match = /TIANAI_READY (\d+)\r?\n/.exec(buffer)
          if (match) finish(null, Number(match[1]))
        }
        proc.stdout.on('data', read)
        proc.once('exit', exited)
        proc.once('error', finish)
      })
      proc.stdout.resume()
      const url = 'http://127.0.0.1:' + port
      const health = await fetch(url + '/health', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(3000) })
      if (!health.ok || !(await health.json()).ok || child !== proc || closed) throw new Error('Tianai health check failed')
      adapter = createTianai({ TIANAI_URL: url, TIANAI_TOKEN: token, TIANAI_TYPE: tianaiTypes.join(',') })
      proc.unref()
      proc.stdin.unref?.()
      proc.stdout.unref?.()
      proc.stderr.unref?.()
      return adapter
    })().catch(err => {
      lastFailure = Date.now()
      if (child) { child.stdin.end(); child.kill(); child = null }
      adapter = null
      throw err
    }).finally(() => { starting = null })
    return starting
  }
  return { ensure, stop, generate: async type => (await ensure()).generate(type), verify: async (id, proof) => {
    // A challenge from a dead process must never be accepted by a replacement.
    const active = adapter
    if (!active || !child || child.exitCode !== null) return false
    return active.verify(id, proof)
  } }
}
let service
export function isExternalTianai (env) {
  return !!(env.TIANAI_URL || env.TIANAI_TOKEN)
}
export function tianaiStatus (env) {
  return isExternalTianai(env)
    ? { mode: 'external', available: !!env.TIANAI_TOKEN }
    : { mode: 'embedded', available: existsSync(jar) && !!findJava() }
}
export function getTianai (env) {
  if (isExternalTianai(env)) return createTianai(env)
  if (!tianaiStatus(env).available) throw new Error('Built-in Tianai runtime is missing')
  return (service ??= createManagedTianai())
}
export async function ensureTianai (env) {
  const provider = getTianai(env)
  if (!isExternalTianai(env)) await provider.ensure()
}
export function stopTianai () {
  service?.stop()
  service = undefined
}
