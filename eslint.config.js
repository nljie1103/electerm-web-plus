import neostandard from 'neostandard'

// Keep the existing Standard-style checks without the obsolete ESLint 8 stack.
export default [
  { ignores: ['dist/**', 'src/client/electerm-react/**', 'public/**', 'src/client/entry-web/rle.js', 'src/client/statics/plus-tianai/**'] },
  ...neostandard({
    env: ['browser', 'node']
  }),
  {
    languageOptions: {
      globals: Object.fromEntries(['log', 'MouseEvent', 'WebSocket', 'FileReader', 'CustomEvent', 'ResizeObserver', 'onmessage', 'self'].map(name => [name, 'readonly']))
    }
  }
]
