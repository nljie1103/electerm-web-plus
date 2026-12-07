import { rmSync, cpSync } from 'node:fs'
import { integrateNativeSettings } from './plus-native-settings.js'

console.log('install required modules')
rmSync('src/client/electerm-react', { recursive: true, force: true })
cpSync('node_modules/@electerm/electerm-react/client', 'src/client/electerm-react', { recursive: true })
integrateNativeSettings('src/client/electerm-react')
console.log('done install required modules')
