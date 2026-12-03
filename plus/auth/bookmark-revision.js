// Inject a server-owned revision into every native bookmark write. Existing
// documents keep their old grant identity until the first native mutation.
// A reinserted or restored document cannot resurrect an earlier grant.
import { randomBytes } from 'node:crypto'
const fresh = doc => doc && typeof doc === 'object' && !Array.isArray(doc)
  ? { ...doc, _plusGrantVersion: randomBytes(24).toString('hex') }
  : doc

export function versionBookmarkWrite (table, op, args, enabled) {
  if (!enabled || table !== 'bookmarks') return args
  if (op === 'insert') return [Array.isArray(args[0]) ? args[0].map(fresh) : fresh(args[0]), ...args.slice(1)]
  if (op === 'update' && args[1] && typeof args[1] === 'object') {
    const doc = args[1]
    return [args[0], doc.$set ? { ...doc, $set: fresh(doc.$set) } : fresh(doc), ...args.slice(2)]
  }
  return args
}
