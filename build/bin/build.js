import { execFileSync } from 'node:child_process'

console.log('start build')
const start = Date.now()
execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'vite-build'], { stdio: 'inherit', shell: process.platform === 'win32' })
execFileSync(process.execPath, ['build/bin/copy.js'], { stdio: 'inherit' })
console.log('done build in ' + (Date.now() - start) / 1000 + ' s')
