// Reads the files of a tar stream (an npm tarball, gunzipped) as they arrive, keeping only those
// `keep` wants: a package's declarations, without holding the whole package in memory.

const BLOCK = 512
const decoder = new TextDecoder()

const field = (header: Uint8Array, start: number, length: number) => {
  const bytes = header.subarray(start, start + length)
  const end = bytes.indexOf(0)

  return decoder.decode(end === -1 ? bytes : bytes.subarray(0, end))
}

// A pax header's "path=…" record, which holds names too long for the header.
function paxPath(data: Uint8Array): string | undefined {
  for (const record of decoder.decode(data).split("\n")) {
    const match = /^\d+ path=(.*)$/.exec(record)

    if (match !== null) return match[1]
  }

  return undefined
}

export async function* readTar(stream: ReadableStream<Uint8Array>, keep: (path: string) => boolean): AsyncGenerator<{ path: string; text: string }> {
  let buffer = new Uint8Array(0)
  // The entry being read: its header said how many bytes follow.
  let entry: { path: string; type: string; size: number; padded: number; parts: Uint8Array[]; keep: boolean } | undefined
  let longName: string | undefined
  let read = 0

  for await (const chunk of stream) {
    const joined = new Uint8Array(buffer.length + chunk.length)
    joined.set(buffer)
    joined.set(chunk, buffer.length)
    buffer = joined
    let offset = 0

    while (true) {
      if (entry === undefined) {
        if (buffer.length - offset < BLOCK) break
        const header = buffer.subarray(offset, offset + BLOCK)
        offset += BLOCK

        // Two empty blocks end the archive.
        if (header.every((byte) => byte === 0)) continue
        const size = Number.parseInt(field(header, 124, 12).trim() || "0", 8)
        const type = field(header, 156, 1)
        const prefix = field(header, 345, 155)
        const name = longName ?? (prefix === "" ? field(header, 0, 100) : `${prefix}/${field(header, 0, 100)}`)
        longName = undefined
        const wanted = type === "x" || type === "L" || ((type === "0" || type === "") && keep(name))
        entry = { path: name, type, size, padded: Math.ceil(size / BLOCK) * BLOCK, parts: [], keep: wanted }
        read = 0
      }

      const take = Math.min(entry.padded - read, buffer.length - offset)

      if (entry.keep) entry.parts.push(buffer.slice(offset, offset + Math.min(take, Math.max(0, entry.size - read))))
      offset += take
      read += take

      if (read < entry.padded) break
      const done = entry
      entry = undefined

      if (!done.keep) continue
      const data = concat(done.parts)

      if (done.type === "x") longName = paxPath(data)
      else if (done.type === "L") longName = decoder.decode(data).replace(/\0.*$/s, "")
      else yield { path: done.path, text: decoder.decode(data) }
    }

    buffer = buffer.slice(offset)
  }
}

function concat(parts: Uint8Array[]): Uint8Array {
  const all = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let at = 0

  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }

  return all
}
