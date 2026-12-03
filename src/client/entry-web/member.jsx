import { createRoot } from 'react-dom/client'
import MemberApp from '../simple-auth/member-app.jsx'
import '../../../node_modules/antd/dist/reset.css'
import '@xterm/xterm/css/xterm.css'
import '../simple-auth/member-app.styl'

createRoot(document.getElementById('member-root')).render(<MemberApp />)
