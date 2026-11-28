import type { ImageContent, TextContent } from "@earendil-works/pi-ai"
import { IMAGE_TYPES, type Attachment } from "../../protocol"
import { APP_ROOT, type SqliteFs } from "../vfs"
import { APP_LAYOUT } from "./layout"

const FOLDER = `${APP_LAYOUT.public}images/`

const extensionOf = (mimeType: Attachment["file"]["mimeType"]) =>
  Object.entries(IMAGE_TYPES).find(([, type]) => type === mimeType)?.[0] ?? "png"

export const fromBase64 = (data: string) => Uint8Array.from(atob(data), (char) => char.charCodeAt(0))

/**
 * Saves the images the person attached as files in the app, named after the names they had, and
 * returns what the builder gets of each: a note saying where its file is, then its view.
 */
export async function saveAttachments(fs: SqliteFs, attachments: Attachment[]): Promise<(TextContent | ImageContent)[]> {
  const parts: (TextContent | ImageContent)[] = []

  for (const attachment of attachments) {
    const path = await freePath(fs, slug(attachment.name), extensionOf(attachment.file.mimeType))
    await fs.writeAppFile(path, fromBase64(attachment.file.data))
    const url = `./${path.slice(APP_LAYOUT.public.length)}`

    parts.push(
      { type: "text", text: `[Attached image, saved in the app as ${APP_ROOT}/${path}; the page shows it from "${url}".]` },
      { type: "image", ...attachment.view },
    )
  }

  return parts
}

function slug(name: string): string {
  const stem = name.replace(/\.[^.]*$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)

  return stem === "" ? "image" : stem
}

async function freePath(fs: SqliteFs, stem: string, extension: string): Promise<string> {
  for (let n = 1; ; n += 1) {
    const path = `${FOLDER}${n === 1 ? stem : `${stem}-${n}`}.${extension}`

    if ((await fs.appFile(path)) === undefined) return path
  }
}
