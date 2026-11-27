import { IMAGE_LIMITS, IMAGE_TYPES, type Attachment } from "../protocol"

const KEPT_AS_IS: ReadonlySet<string> = new Set(Object.values(IMAGE_TYPES))

/** Reads an image the person picked into an Attachment, shrinking both copies to IMAGE_LIMITS. */
export async function toAttachment(file: File): Promise<Attachment> {
  const bitmap = await createImageBitmap(file)

  try {
    const view = await fit(bitmap, "image/jpeg", IMAGE_LIMITS.view)

    // The app's copy stays as it came when it can; otherwise WebP keeps transparency where a
    // browser can make one, and PNG does where it can't.
    const original =
      KEPT_AS_IS.has(file.type) && file.size <= IMAGE_LIMITS.file.bytes
        ? file
        : await fit(bitmap, "image/webp", { longestEdge: 2400, ...IMAGE_LIMITS.file })

    return {
      name: file.name,
      // SAFETY: a type from KEPT_AS_IS, or what canvas encoding gives: WebP or its PNG fallback.
      file: { mimeType: original.type as Attachment["file"]["mimeType"], data: await base64(original) },
      view: { mimeType: "image/jpeg", data: await base64(view) },
    }
  } finally {
    bitmap.close()
  }
}

// Encodes `bitmap` as `type`, smaller and lower quality until it fits.
async function fit(bitmap: ImageBitmap, type: string, limit: { longestEdge: number; bytes: number }): Promise<Blob> {
  let scale = Math.min(1, limit.longestEdge / Math.max(bitmap.width, bitmap.height))

  for (;;) {
    for (const quality of [0.85, 0.7, 0.55]) {
      const blob = await encode(bitmap, scale, type, quality)

      if (blob.size <= limit.bytes) return blob
    }

    scale *= 0.75
  }
}

async function encode(bitmap: ImageBitmap, scale: number, type: string, quality: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)))
  const context = canvas.getContext("2d")

  if (context === null) throw new Error("This browser can't draw images.")

  // JPEG has no transparency: what's see-through turns white rather than black.
  if (type === "image/jpeg") {
    context.fillStyle = "#fff"
    context.fillRect(0, 0, canvas.width, canvas.height)
  }

  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)

  return await canvas.convertToBlob({ type, quality })
}

async function base64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ""

  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000))
  }

  return btoa(binary)
}

export const viewUrl = (attachment: Attachment) => `data:${attachment.view.mimeType};base64,${attachment.view.data}`
