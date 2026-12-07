const encoder = new TextEncoder()
export const inputBytes = value => encoder.encode(value).byteLength
export function inputChunk (value, maxBytes = 4096) {
  let bytes = 0
  let end = 0
  for (const char of value) {
    const size = inputBytes(char)
    if (bytes + size > maxBytes) break
    bytes += size
    end += char.length
  }
  return value.slice(0, end)
}
