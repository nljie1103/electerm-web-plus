import pkg from 'shelljs'
import { integrateNativeSettings } from './plus-native-settings.js'

const { echo, rm, cp } = pkg

echo('install required modules')

rm('-rf', 'src/client/electerm-react')
if (!cp('-r', 'node_modules/@electerm/electerm-react/client', 'src/client/electerm-react').code) {
  integrateNativeSettings('src/client/electerm-react')
} else {
  throw new Error('Failed to copy upstream UI')
}
echo('done install required modules')
