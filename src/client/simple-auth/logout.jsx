import Fetch from '../electerm-react/common/fetch.jsx'
import { auto } from 'manate/react'
import {
  LogoutOutlined,
  RollbackOutlined
} from '@ant-design/icons'
import './logout.styl'

export default auto(function Logout (props) {
  const handleLogout = async () => {
    const ok = await Fetch.post(window.et.url(window.et.memberNativePreview ? '/api/plus/member/logout' : '/api/logout'), {}, {
      handleResponse: () => true
    })
    if (ok) {
      if (window.et.memberNativePreview) window.location.assign(window.et.url('/member'))
      else window.location.reload()
    }
  }

  if (!props.store.logined || !window.et.authEnabled) {
    return null
  }

  return (
    <div className='logout-icon'>
      {window.et.memberNativePreview && (
        <RollbackOutlined className='pointer font16 control-icon iblock mg1r' title='Return to member workspace / 返回兼容工作台' onClick={() => window.location.assign(window.et.url('/member'))} />
      )}
      <LogoutOutlined
        className='pointer font16 control-icon iblock'
        onClick={handleLogout}
      />
    </div>
  )
})
