// Adapter for the upstream renderer, never a pass-through to global RPC.
import { DatabaseSync } from 'node:sqlite'
import { existsSync, lstatSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import defaults from '../../src/app/common/config-default.js'
import seed from '../../src/app/upgrade/db-defaults.js'
import * as locales from '@electerm/electerm-locales'
import { algorithmChoices } from '../../src/app/server/ssh2-supported.js'
import { listItermThemes } from '../../src/app/lib/iterm-theme.js'

const personal = new Set(['terminalThemes', 'quickCommands', 'terminalCommandHistory', 'triggers', 'history', 'lastStates'])
const readonly = new Set(['bookmarks', 'bookmarkGroups'])
const seedTables = new Map(seed.filter(row => personal.has(row.db)).map(row => [row.db, row.data]))
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 256
const object = value => value && typeof value === 'object' && !Array.isArray(value)
const dataId = id => id === 'lastDataUpdateTime' || (typeof id === 'string' && id.endsWith(':order') && personal.has(id.slice(0, -6)))
const prefs = new Set([...Object.keys(defaults), 'language', 'theme', 'shortcuts', 'hotkeys'])
const forced = { initDefaultTabOnStart: false, restoreSessionOnStart: false, restoreTerminalSessionOnReload: false, onStartSessions: [], enableGlobalProxy: false, saveTerminalLogToFile: false, checkUpdateOnStart: false, autoReconnectTerminal: false, syncSetting: { autoSync: false }, leftSideBarIcons: ['bookmarks', 'terminalThemes', 'setting'], host: '127.0.0.1', useSystemTitleBar: true }
const bounds = { fontSize: [6, 72], zoom: [0.25, 4], opacity: [0, 1], scrollback: [0, 100000], terminalBackgroundFilterOpacity: [0, 1], terminalBackgroundFilterBlur: [0, 100], terminalBackgroundFilterBrightness: [0, 4], terminalBackgroundFilterGrayscale: [0, 1], terminalBackgroundFilterContrast: [0, 4], keepaliveInterval: [0, 3600000], keepaliveCountMax: [0, 1000], terminalTimeout: [0, 3600000], sshReadyTimeout: [0, 3600000] }
const enums = { cursorStyle: ['block', 'underline', 'bar'], rendererType: ['dom', 'canvas', 'webgl'], rightClickBehavior: ['context', 'paste', 'passthrough'], terminalType: defaults.terminalTypes }
const safeString = value => typeof value === 'string' && value.length <= 4096 && !value.includes(String.fromCharCode(0))
function validPreference (key, value, themeExists) {
  if (key === 'language') return typeof value === 'string' && Object.hasOwn(locales, value) && value !== 'default'
  if (key === 'theme') return validId(value) && themeExists(value)
  if (key === 'shortcuts' || key === 'hotkeys') return object(value) && Object.keys(value).length <= 256 && Object.entries(value).every(([k, v]) => validId(k) && safeString(v))
  if (Object.hasOwn(bounds, key)) return typeof value === 'number' && Number.isFinite(value) && value >= bounds[key][0] && value <= bounds[key][1]
  if (Object.hasOwn(enums, key)) return enums[key].includes(value)
  const exemplar = defaults[key]
  if (Array.isArray(exemplar)) return Array.isArray(value) && value.length <= 256 && value.every(safeString)
  if (typeof exemplar === 'string') return safeString(value)
  if (typeof exemplar === 'boolean') return typeof value === 'boolean'
  if (typeof exemplar === 'number') return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 3600000
  return false
}
const clean = (input, themeExists) => Object.fromEntries(Object.entries(input || {}).filter(([key, value]) => prefs.has(key) && !Object.hasOwn(forced, key) && validPreference(key, value, themeExists)))
const fail = () => { throw new Error('Member native operation unavailable') }

export function openNativeProfiles (directory) {
  const path = resolve(directory, 'native-profiles.sqlite')
  if (!existsSync(path)) {
    try { writeFileSync(path, '', { flag: 'wx', mode: 0o600 }) } catch (err) { if (err.code !== 'EEXIST') throw err }
  }
  const stat = lstatSync(path)
  if (!stat.isFile() || (stat.mode & 0o077)) throw new Error('Private native profile storage required')
  const db = new DatabaseSync(path)
  db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS profile_rows (owner TEXT NOT NULL, tbl TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(owner,tbl,id)); CREATE TABLE IF NOT EXISTS profile_seed (owner TEXT PRIMARY KEY)')
  const get = db.prepare('SELECT data FROM profile_rows WHERE owner=? AND tbl=? AND id=?')
  const all = db.prepare('SELECT data FROM profile_rows WHERE owner=? AND tbl=? ORDER BY id')
  const put = db.prepare('INSERT INTO profile_rows VALUES(?,?,?,?) ON CONFLICT(owner,tbl,id) DO UPDATE SET data=excluded.data')
  const del = db.prepare('DELETE FROM profile_rows WHERE owner=? AND tbl=? AND id=?')
  const count = db.prepare('SELECT count(*) AS n, coalesce(sum(length(data)),0) AS bytes FROM profile_rows WHERE owner=?')
  function write (owner, table, row) {
    if (!object(row) || !validId(row._id)) fail()
    const data = JSON.stringify(row)
    if (Buffer.byteLength(data) > 65536) fail()
    put.run(owner, table, row._id, data)
  }
  function transaction (owner, fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      const size = count.get(owner)
      if (size.n > 3000 || size.bytes > 4 * 1024 * 1024) fail()
      db.exec('COMMIT')
      return result
    } catch (err) { db.exec('ROLLBACK'); throw err }
  }
  const row = (owner, table, id) => JSON.parse(get.get(owner, table, id)?.data || 'null')
  function ready (owner) {
    if (!validId(owner)) fail()
    transaction(owner, () => {
      if (!db.prepare('INSERT OR IGNORE INTO profile_seed VALUES(?)').run(owner).changes) return
      for (const [table, rows] of seedTables) for (const item of rows) write(owner, table, item)
    })
  }
  function config (owner) {
    ready(owner)
    return { ...defaults, ...clean(row(owner, 'config', 'preferences')?.value, id => !!get.get(owner, 'terminalThemes', id)), ...forced }
  }
  function saveConfig (owner, value) {
    if (!object(value)) fail()
    ready(owner)
    transaction(owner, () => write(owner, 'config', { _id: 'preferences', value: clean(value, id => !!get.get(owner, 'terminalThemes', id)) }))
    return true
  }
  async function rpc (owner, func, args, inventory) {
    ready(owner)
    if (!Array.isArray(args) || args.length > 5) fail()
    const read = (table, query = {}) => {
      if (!object(query) || Object.keys(query).some(k => k !== '_id') || (Object.hasOwn(query, '_id') && !validId(query._id))) fail()
      const rows = readonly.has(table)
        ? inventory[table]
        : personal.has(table) || table === 'data'
          ? all.all(owner, table).map(r => JSON.parse(r.data))
          : []
      return Object.hasOwn(query, '_id') ? rows.filter(r => r._id === query._id) : rows
    }
    switch (func) {
      case 'init': return { config: config(owner), isPortable: true, installSrc: '', langs: Object.keys(locales).filter(id => id !== 'default').map(id => ({ id, ...locales[id] })), langMap: locales }
      case 'saveUserConfig': return saveConfig(owner, args[0])
      case 'resetUserConfig':
        if (args.length) fail()
        transaction(owner, () => del.run(owner, 'config', 'preferences'))
        return true
      case 'loadInitData': {
        const names = args[0]
        if (!Array.isArray(names) || names.length > 30 || names.some(n => !validId(n))) fail()
        return { tables: Object.fromEntries(names.map(n => [n, { rows: read(n), order: row(owner, 'data', n + ':order')?.value }])), lastDataUpdateTime: row(owner, 'data', 'lastDataUpdateTime')?.value }
      }
      case 'dbAction': {
        const [table, op, query, changes] = args
        if (!validId(table)) fail()
        if (op === 'find') return read(table, query)
        if (op === 'findOne') return read(table, query)[0] || null
        if (!personal.has(table) && table !== 'data') fail()
        return transaction(owner, () => {
          if (op === 'insert' && personal.has(table)) {
            const rows = Array.isArray(query) ? query : [query]
            if (rows.length > 256) fail()
            for (const doc of rows) write(owner, table, doc)
            return true
          }
          if (!object(query) || Object.keys(query).length !== 1 || !validId(query._id) || (table === 'data' && !dataId(query._id))) fail()
          if (op === 'remove') return !!del.run(owner, table, query._id).changes
          if (op !== 'update' || !object(changes?.$set) || Object.keys(changes).length !== 1) fail()
          write(owner, table, { ...row(owner, table, query._id), ...changes.$set, _id: query._id })
          return true
        })
      }
      case 'ssh-algorithms':
        if (args.length) fail()
        return algorithmChoices()
      case 'listItermThemes': return listItermThemes()
      case 'loadFontList': return ['monospace', 'Maple Mono', 'Fira Code', 'Courier New']
      case 'checkDbUpgrade':
      case 'checkMigrate':
      case 'getPendingDeepLink':
      case 'getPendingVvFile': return false
      case 'listSerialPorts':
      case 'loadSshConfig':
      case 'listWidgets':
      case 'listWidgetInstances':
      case 'getWidgetStyles':
      case 'getWidgetAssetInstances': return []
      case 'getScreenSize': return { width: 1920, height: 1080 }
      case 'getEnv': return {}
      case 'setBackgroundColor':
      case 'setWindowSize':
      case 'registerDeepLink': return true
      default: return fail()
    }
  }
  return { config, rpc, close: () => db.close() }
}

export function nativeBookmarkProjection (data) {
  const ids = new Map(data.bookmarks.map(row => [row.resourceId, row.id]))
  const bookmarks = data.bookmarks.map(row => ({ _id: row.id, title: row.title, host: row.host, port: row.port, username: row.username, type: 'ssh', enableSsh: row.terminal, enableSftp: false, authType: row.authType, plusResourceId: row.resourceId, plusCanConnect: row.terminal === true, plusHasSftp: row.sftp?.includes('sftp:list') === true, plusCanEdit: row.canEdit === true, plusCanDelete: row.canDelete === true }))
  const groups = data.groups.map(row => ({ _id: row.id, title: row.title, bookmarkIds: row.resourceIds.map(id => ids.get(id)).filter(Boolean), bookmarkGroupIds: row.childIds }))
  const grouped = new Set(groups.flatMap(row => row.bookmarkIds))
  const ungrouped = bookmarks.filter(row => !grouped.has(row._id)).map(row => row._id)
  if (!groups.length || ungrouped.length) {
    const existing = groups.find(row => row._id === 'default')
    if (existing) existing.bookmarkIds.push(...ungrouped)
    else groups.push({ _id: 'default', title: 'default', bookmarkIds: ungrouped, bookmarkGroupIds: [] })
  }
  return { bookmarks, bookmarkGroups: groups }
}
