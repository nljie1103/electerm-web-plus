// Apply the small Plus navigation adapter to the fresh upstream UI copy.
// Exact anchors deliberately fail on upstream drift rather than silently
// losing the setting tab or replacing unrelated upstream code.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export function integrateNativeSettings (root) {
  const changes = [
    ['components/bookmark-form/form-renderer.jsx', [
      ['    if (res.enableSsh === false && res.enableSftp === false) {', "    if (window.et.memberNativePreview && evt !== 'connect') {\n      return message.warning(window.store.config.language === 'zh_cn' ? '原版书签编辑暂未开放，请在普通用户工作台按授权修改书签。' : 'Native bookmark editing is not enabled yet. Use the member workspace to edit authorized bookmarks.')\n    }\n    if (res.enableSsh === false && res.enableSftp === false) {"],
      ['      <SubmitButtons', "      {window.et.memberNativePreview && <p className='pd1x'><a href={window.et.url('/member')}>{window.store.config.language === 'zh_cn' ? '书签编辑暂不可用，返回用户工作台修改已授权书签' : 'Native bookmark editing is not yet available. Edit authorized bookmarks in the member workspace.'}</a></p>}\n      <SubmitButtons"]
    ]],
    ['components/sidebar/left-sidebar-icons.jsx', [
      ['  SettingOutlined,', '  SettingOutlined,\n  SafetyOutlined,\n  TeamOutlined,'],
      ["import { defaultLeftSideBarIcons } from '../../common/left-sidebar-icon-defs'", "import { defaultLeftSideBarIcons } from '../../common/left-sidebar-icon-defs'\nimport { modals } from '../../common/constants'\nimport { securityTab, securityLabel, selectSecurityTab, withSecuritySidebarIcon, accountsTab, accountsLabel, selectAccountsTab } from '../../../simple-auth/security-navigation.js'"],
      ['    settingSync: (', "    [securityTab]: (\n      <SideIcon key={securityTab} title={securityLabel()} active={props.securityActive}>\n        <SafetyOutlined role='button' tabIndex={0} aria-label={securityLabel()} className='iblock font20 control-icon plus-login-security-icon'\n          onClick={() => selectSecurityTab(window.store, { toggle: true, modal: modals.setting })}\n          onKeyDown={event => {\n            if (event.key === 'Enter' || event.key === ' ') {\n              event.preventDefault()\n              selectSecurityTab(window.store, { toggle: true, modal: modals.setting })\n            }\n          }}\n        />\n      </SideIcon>\n    ),\n    [accountsTab]: (\n      <SideIcon key={accountsTab} title={accountsLabel()} active={props.accountsActive}>\n        <TeamOutlined role='button' tabIndex={0} aria-label={accountsLabel()} className='iblock font20 control-icon plus-user-management-icon'\n          onClick={() => selectAccountsTab(window.store, { toggle: true, modal: modals.setting })}\n          onKeyDown={event => {\n            if (event.key === 'Enter' || event.key === ' ') {\n              event.preventDefault()\n              selectAccountsTab(window.store, { toggle: true, modal: modals.setting })\n            }\n          }}\n        />\n      </SideIcon>\n    ),\n    settingSync: ("],
      ['return ids.map(id => registry[id] || null)', 'return withSecuritySidebarIcon(ids).map(id => registry[id] || null)']
    ]],
    ['components/sidebar/index.jsx', [
      ["import LeftSidebarIcons from './left-sidebar-icons'", "import LeftSidebarIcons from './left-sidebar-icons'\nimport { securityTab, accountsTab } from '../../../simple-auth/security-navigation.js'"],
      ['          settingActive={settingActive}', '          settingActive={settingActive}\n          securityActive={showSetting && settingTab === securityTab}\n          accountsActive={showSetting && settingTab === accountsTab}']
    ]],
    ['components/setting-panel/setting-modal.jsx', [
      ["import ResponsiveTabs from '../common/responsive-tabs'", "import ResponsiveTabs from '../common/responsive-tabs'\nimport { securityAvailable, securityLabel, securityTab, selectSecurityTab, accountsAvailable, accountsLabel, accountsTab, selectAccountsTab } from '../../../simple-auth/security-navigation.js'"],
      ["const TabThemes = lazy(() => import('./tab-themes'))", "const TabThemes = lazy(() => import('./tab-themes'))\nconst TabLoginSecurity = lazy(() => import('../../../simple-auth/plus-security-settings.jsx'))\nconst TabUserManagement = lazy(() => import('../../../simple-auth/plus-user-management.jsx'))"],
      ['const list = settingTab === settingMap.bookmarks', 'const list = settingTab === settingMap.bookmarks || settingTab === securityTab || settingTab === accountsTab'],
      ['    if (!isAIDisabled()) {', '    if (securityAvailable()) {\n      items.splice(2, 0, { key: securityTab, label: securityLabel(), children: null })\n    }\n    if (accountsAvailable()) {\n      items.splice(securityAvailable() ? 3 : 2, 0, { key: accountsTab, label: accountsLabel(), children: null })\n    }\n    if (!isAIDisabled()) {'],
      ['      onChange: store.handleChangeSettingTab,', '      onChange: key => key === securityTab ? selectSecurityTab(store) : key === accountsTab ? selectAccountsTab(store) : store.handleChangeSettingTab(key),'],
      ['            <TabThemes', '            {settingTab === securityTab && securityAvailable() && <TabLoginSecurity />}\n            {settingTab === accountsTab && accountsAvailable() && <TabUserManagement />}\n            <TabThemes']
    ]]
  ]
  const output = changes.map(([file, edits]) => {
    const path = resolve(root, file)
    let source = readFileSync(path, 'utf8')
    for (const [before, after] of edits) {
      if (source.split(before).length !== 2) {
        throw new Error('Plus native UI integration: upstream anchor changed in ' + file)
      }
      source = source.replace(before, after)
    }
    return [path, source]
  })
  for (const [path, source] of output) writeFileSync(path, source)
}
