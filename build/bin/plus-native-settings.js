// Apply the small Plus navigation adapter to the fresh upstream UI copy.
// Exact anchors deliberately fail on upstream drift rather than silently
// losing the setting tab or replacing unrelated upstream code.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export function integrateNativeSettings (root) {
  const changes = [
    ["components/bookmark-form/form-renderer.jsx", [
      ["    if (res.enableSsh === false && res.enableSftp === false) {", "    if (window.et.memberNativePreview) {\n      if (!props.formData?.plusCanEdit || !props.formData?.plusResourceId) {\n        return message.warning('Bookmark editing denied')\n      }\n      if (!['save', 'submit'].includes(evt)) return message.warning('Use the authorized bookmark to connect')\n      try {\n        const result = await window.et.saveMemberBookmark(props.formData, res)\n        if (result.needsReauthorization) window.alert(window.store.config.language === 'zh_cn' ? '已保存，请管理员重新授权受影响的账户。' : 'Saved. Ask the administrator to reauthorize affected accounts.')\n        window.location.reload()\n      } catch (err) {\n        message.error(err.message)\n      }\n      return\n    }\n    if (res.enableSsh === false && res.enableSftp === false) {"],
      ["  const tabs = typeof config.tabs === 'function' ? (config.tabs() || []) : (config.tabs || [])", "  const member = window.et.memberNativePreview\n  const canEdit = props.formData?.plusCanEdit === true && !!props.formData?.plusResourceId\n  const allTabs = typeof config.tabs === 'function' ? (config.tabs() || []) : (config.tabs || [])\n  const tabs = member ? allTabs.filter(tab => tab.key === 'auth').map(tab => ({ ...tab, fields: tab.fields.filter(f => ['title', 'host', 'username', 'authType', '__auth__', 'port'].includes(f.name)) })) : allTabs\n  if (member && !canEdit) {\n    return <p role='status' className='pd1x'>{window.store.config.language === 'zh_cn' ? '没有此书签的编辑权限，或该操作尚未开放。' : 'Bookmark editing is not permitted or not yet available.'}</p>\n  }"],
      ["      <SubmitButtons\n", "      {member && <p className='pd1x'>{window.store.config.language === 'zh_cn' ? '仅支持基本 SSH 连接设置，留空凭据可在连接地址和认证方式不变时保留原凭据。保存后其他用户需要重新授权。' : 'Basic SSH settings only. Leave credentials blank to preserve them when the endpoint and authentication type are unchanged. Other users need reauthorization after saving.'}</p>}\n      {member ? <button type='submit' className='ant-btn ant-btn-primary'>{window.translate('save')}</button> : <SubmitButtons\n"],
      ["        onTestConnection={testConnection}\n      />", "        onTestConnection={testConnection}\n      />}"]
    ]],
    ["components/tree-list/tree-item-op.jsx", [
      ["  const buttons = []", "  const buttons = []\n  if (window.et.memberNativePreview) {\n    if (isGroup) return staticList ? <FolderOpenOutlined onClick={handleOpenAll} /> : null\n    return item.plusCanEdit ? <EditOutlined title={e('edit')} className='edit-icon' onClick={handleEditItem} /> : null\n  }"]
    ]],
    ["components/tree-list/tree-list.jsx", [
      ["    if (bookmark) {\n      (act || this.props.onClickItem)(bookmark)", "    if (bookmark) {\n      if (window.et.memberNativePreview && (this.props.staticList ? !bookmark.plusCanConnect : !bookmark.plusCanEdit)) return\n      (act || this.props.onClickItem)(bookmark)"],
      ["    if (bookmark) {\n      onDoubleClickItem(bookmark)", "    if (bookmark) {\n      if (window.et.memberNativePreview && !bookmark.plusCanConnect) return\n      onDoubleClickItem(bookmark)"],
      ["  editItem = (e, item, isGroup) => {\n    e.stopPropagation()", "  editItem = (e, item, isGroup) => {\n    e.stopPropagation()\n    if (window.et.memberNativePreview && (isGroup || !item.plusCanEdit)) return"],
      ["              : this.renderNewButtons()", "              : window.et.memberNativePreview ? null : this.renderNewButtons()"]
    ]],
    ["components/tree-list/tree-list-item.jsx", [
      ["    prevProps.item.id === nextProps.item.id &&", "    prevProps.item.id === nextProps.item.id &&\n    prevProps.item.plusCanConnect === nextProps.item.plusCanConnect &&\n    prevProps.item.plusHasSftp === nextProps.item.plusHasSftp &&\n    prevProps.item.plusCanEdit === nextProps.item.plusCanEdit &&"],
      ["  const cls = classnames(", "  const member = window.et.memberNativePreview && !isGroup\n  const viewOnly = member && !item.plusCanConnect && !item.plusHasSftp && !item.plusCanEdit && !item.plusCanDelete\n  const disabled = member && (props.staticList ? !item.plusCanConnect : !item.plusCanEdit)\n  const permissionLabel = member && !item.plusCanConnect\n    ? (item.plusHasSftp ? 'SFTP' : viewOnly ? (window.store.config.language === 'zh_cn' ? '仅查看' : 'View only') : (window.store.config.language === 'zh_cn' ? '禁止连接' : 'No connection'))\n    : ''\n  const cls = classnames("],
      ["      'is-category': isGroup,", "      'is-category': isGroup,\n      'plus-bookmark-disabled': disabled,"],
      ["    onClick: onSelect,", "    onClick: disabled ? undefined : onSelect,\n    'aria-disabled': disabled ? true : undefined,"],
      ["        <span className='elli'>{titleHighlight}</span>", "        <span className='elli'>{titleHighlight}</span>\n        {permissionLabel && <span className='plus-bookmark-permission' title={permissionLabel}>{permissionLabel}</span>}"],
      ["    draggable: true,", "    draggable: !window.et.memberNativePreview,"]
    ]],
    ["store/setting.js", [
      ["    const bookmarks = store.bookmarks\n    const item = copy(", "    const bookmarks = store.bookmarks\n    if (window.et.memberNativePreview && !bookmarks.find(it => it.id === id)?.plusCanConnect) return\n    const item = copy("]
    ]],
    ["components/sidebar/bookmark-select.jsx", [
      ["  const openBookmark = (item) => {", "  const openBookmark = (item) => {\n    if (window.et.memberNativePreview && !item.plusCanConnect) return"]
    ]],
    ["components/bookmark-form/tree-select.jsx", [
      ["function buildData (bookmarks, bookmarkGroups, searchText = '') {", "function buildData (bookmarks, bookmarkGroups, searchText = '', type) {"],
      ["      title: createTitleWithTag(x)", "      title: createTitleWithTag(x),\n      ...(window.et.memberNativePreview && { disabled: type === 'delete' || !x.plusCanConnect, disableCheckbox: type === 'delete' || !x.plusCanConnect })"],
      ["buildData(bookmarks, bookmarkGroups, searchText), [bookmarks, bookmarkGroups, searchText, refreshKey]", "buildData(bookmarks, bookmarkGroups, searchText, type), [bookmarks, bookmarkGroups, searchText, refreshKey, type]"]
    ]],
    ["components/tree-list/tree-list.styl", [
      [".tree-item-title\n  flex-grow 1", "// Member-only permissions: keep the label visible beside truncated names.\n.tree-item.plus-bookmark-disabled\n  cursor not-allowed\n  opacity .65\n  &:hover\n    cursor not-allowed\n    background transparent\n    color inherit\n  .tree-item-title\n    cursor not-allowed\n.plus-bookmark-permission\n  font-size 10px\n  line-height 16px\n  padding 0 4px\n  margin-left 5px\n  border 1px solid currentColor\n  border-radius 3px\n  opacity .9\n.tree-item-title\n  flex-grow 1"]
    ]],
    ["components/widgets/custom-widget-panel.jsx", [
      ["  const uiBase = window.et.isWebApp\n    ? webUrl(`/api/widget-ui/${id}`)\n    : `electerm-widget://${id}`\n  const src = `${uiBase}/${ui}${nonce ? `?r=${nonce}` : ''}`", "  const [ticketBase, setTicketBase] = useState('')\n  useEffect(() => {\n    if (!window.et.isWebApp) return\n    const controller = new AbortController()\n    setTicketBase('')\n    fetch(webUrl(`/api/widget-ui-ticket/${id}`), { method: 'POST', credentials: 'same-origin', signal: controller.signal })\n      .then(response => { if (!response.ok) throw new Error('Widget asset authorization failed'); return response.json() })\n      .then(data => { if (!controller.signal.aborted) setTicketBase(data.path) })\n      .catch(err => { if (!controller.signal.aborted) setError(err.message) })\n    return () => controller.abort()\n  }, [id, nonce])\n  const uiBase = window.et.isWebApp ? ticketBase : `electerm-widget://${id}`\n  const src = uiBase ? `${uiBase}/${ui}${nonce ? `?r=${nonce}` : ''}` : undefined"],
      ["      <iframe\n        key={nonce}", "      {src && <iframe\n        key={nonce}"],
      ["      />\n    </div>\n  )\n})", "      />}\n    </div>\n  )\n})"]
    ]],
    ["components/bookmark-form/index.jsx", [
      ["            {this.renderAIButton(isNew)}\n            {this.renderCopy()}", "            {!window.et.memberNativePreview && this.renderAIButton(isNew)}\n            {!window.et.memberNativePreview && this.renderCopy()}"],
      ["          {this.renderTypes(bookmarkType, isNew, keys)}", "          {!window.et.memberNativePreview && this.renderTypes(bookmarkType, isNew, keys)}"]
    ]],
    ['components/sidebar/left-sidebar-icons.jsx', [
      ['  SettingOutlined,', '  SettingOutlined,\n  SafetyOutlined,\n  TeamOutlined,'],
      ["import { normalizeLeftSideBarIcons } from '../../common/left-sidebar-icon-defs'", "import { normalizeLeftSideBarIcons } from '../../common/left-sidebar-icon-defs'\nimport { modals } from '../../common/constants'\nimport { securityTab, securityLabel, selectSecurityTab, withSecuritySidebarIcon, accountsTab, accountsLabel, selectAccountsTab } from '../../../simple-auth/security-navigation.js'"],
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
