/**
 * build
 */
import pkg from 'shelljs'
const { exec, echo } = pkg

echo('start build')

const timeStart = Date.now()

// echo('clean')
// exec('npm run clean')
echo('js/css file')
if (exec('npm run vite-build').code) process.exit(1)
echo('copy file')
if (exec('node ./build/bin/copy.js').code) process.exit(1)

const endTime = Date.now()
echo(`done build in ${(endTime - timeStart) / 1000} s`)
