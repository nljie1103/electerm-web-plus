import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { integrateNativeSettings } from '../../build/bin/plus-native-settings.js'
import { securityTab, withSecuritySidebarIcon, selectSecurityTab, securityAvailable, accountsTab, accountsAvailable, selectAccountsTab } from '../../src/client/simple-auth/security-navigation.js'

test('security entry is placed immediately after native settings, independent of saved order', () => {
  const original = ['quickConnect', 'setting', 'widgets']
  assert.deepEqual(withSecuritySidebarIcon(original, true), ['quickConnect', 'setting', securityTab, accountsTab, 'widgets'])
  assert.deepEqual(original, ['quickConnect', 'setting', 'widgets'])
  assert.deepEqual(withSecuritySidebarIcon(['setting', securityTab, accountsTab, 'widgets'], false), ['setting', 'widgets'])
  assert.deepEqual(withSecuritySidebarIcon(['widgets'], true), ['widgets', securityTab, accountsTab])
  assert.deepEqual(withSecuritySidebarIcon(['setting', accountsTab, securityTab, accountsTab], true), ['setting', securityTab, accountsTab])
})

test('both navigation routes share a guarded native setting tab', () => {
  const oldWindow = globalThis.window
  const store = {
    logined: true,
    config: { language: 'zh_cn' },
    showModal: 0,
    storeAssign (v) { Object.assign(this, v) },
    setSettingItem (v) { this.settingItem = v },
    openSettingModal () { this.showModal = 1 },
    hideSettingModal () { this.showModal = 0 }
  }
  try {
    globalThis.window = { et: { plusSecuritySettings: true }, store }
    assert.equal(securityAvailable(), true)
    selectSecurityTab(store, { toggle: true, modal: 1 })
    assert.equal(store.settingTab, securityTab)
    assert.equal(store.settingItem.title, '登录安全')
    assert.equal(store.settingMobileView, 'content')
    selectSecurityTab(store, { toggle: true, modal: 1 })
    assert.equal(store.showModal, 0)
    selectSecurityTab(store)
    assert.equal(store.showModal, 1)
    store.showModal = 0
    assert.equal(accountsAvailable(), true)
    selectAccountsTab(store)
    assert.equal(store.settingTab, accountsTab)
    assert.equal(store.settingItem.title, '用户管理')
    selectAccountsTab(store, { toggle: true, modal: 1 })
    assert.equal(store.showModal, 0)
    store.logined = false
    selectAccountsTab(store)
    assert.equal(store.showModal, 0)
    selectSecurityTab(store)
    assert.equal(store.showModal, 0)
    store.logined = true
    window.et.plusSecuritySettings = false
    selectSecurityTab(store)
    assert.equal(store.showModal, 0)
  } finally {
    globalThis.window = oldWindow
  }
})

test('upstream UI adapter integrates both entries and fails without partial writes on upstream drift', t => {
  const directory = mkdtempSync(join(tmpdir(), 'plus-native-ui-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const files = ['components/sidebar/left-sidebar-icons.jsx', 'components/sidebar/index.jsx', 'components/setting-panel/setting-modal.jsx', 'components/bookmark-form/form-renderer.jsx', 'components/tree-list/tree-item-op.jsx', 'components/tree-list/tree-list.jsx', 'components/tree-list/tree-list-item.jsx', 'components/bookmark-form/index.jsx', 'store/setting.js', 'components/sidebar/bookmark-select.jsx', 'components/bookmark-form/tree-select.jsx', 'components/tree-list/tree-list.styl', 'components/widgets/custom-widget-panel.jsx']
  for (const file of files) {
    const target = join(directory, file)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, readFileSync(join('node_modules/@electerm/electerm-react/client', file)))
  }
  const sidebar = join(directory, files[0])
  const untouched = readFileSync(sidebar, 'utf8')
  const modal = join(directory, files[2])
  const originalModal = readFileSync(modal, 'utf8')
  writeFileSync(modal, originalModal.replace('const TabThemes = lazy', 'const TabThemes = changed'))
  assert.throws(() => integrateNativeSettings(directory), /upstream anchor changed/)
  assert.equal(readFileSync(sidebar, 'utf8'), untouched)
  writeFileSync(modal, originalModal)
  integrateNativeSettings(directory)
  assert.match(readFileSync(join(directory, files[3]), 'utf8'), /member && !canEdit/)
  assert.match(readFileSync(sidebar, 'utf8'), /withSecuritySidebarIcon\(ids\)/)
  assert.match(readFileSync(modal, 'utf8'), /items\.splice\(2, 0, \{ key: securityTab/)
  assert.match(readFileSync(modal, 'utf8'), /<TabLoginSecurity \/>/)
  assert.match(readFileSync(modal, 'utf8'), /<TabUserManagement \/>/)
  assert.match(readFileSync(sidebar, 'utf8'), /plus-user-management-icon/)
  assert.match(readFileSync(modal, 'utf8'), /key: accountsTab, label: accountsLabel/)
  assert.doesNotMatch(readFileSync('src/client/simple-auth/plus-security-settings.jsx', 'utf8'), /AccountManagement/)
  assert.match(readFileSync('src/client/simple-auth/plus-user-management.jsx', 'utf8'), /<AccountManagement zh=/)
})
