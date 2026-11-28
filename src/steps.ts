// The builder's steps, in the words the chat shows. worker/tools.ts makes one of each tool call it
// sees: an action and, for most, a target (a file's path in the app, a request, a device, a skill).

/** `short`: how a summary of several steps names a target (a file by its name alone). */
type Words = { doing: (target: string | undefined) => string; done: (targets: string[]) => string; short?: (target: string) => string }

const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1)
const files = (paths: string[]) => (paths.length === 1 ? (paths[0] ?? "") : `${paths.length} files`)

const WORDS = {
  look: {
    doing: (path) => (path === undefined ? "Looking around" : `Looking at ${fileName(path)}`),
    done: (paths) => (paths.length === 0 ? "Looked around" : `Looked at ${files(paths)}`),
    short: fileName,
  },
  write: { doing: (path) => `Writing ${path === undefined ? "a file" : fileName(path)}`, done: (paths) => `Wrote ${files(paths)}`, short: fileName },
  change: { doing: (path) => `Changing ${path === undefined ? "a file" : fileName(path)}`, done: (paths) => `Changed ${files(paths)}`, short: fileName },
  data: { doing: () => "Working on the data", done: () => "Worked on the data" },
  try: {
    doing: (request) => `Trying ${request ?? "the app"}`,
    done: (requests) => (requests.length === 1 ? `Tried ${requests[0] ?? ""}` : `Tried ${requests.length} things`),
  },
  see: {
    doing: (device) => `Looking at the app${device === undefined ? "" : ` on ${device}`}`,
    done: (devices) => (devices.length === 0 ? "Looked at the app" : `Looked at the app on ${devices.join(" and ")}`),
  },
  learn: { doing: (skill) => `Reading up on ${skill ?? "a skill"}`, done: (skills) => `Read up on ${skills.join(", ")}` },
} satisfies Record<string, Words>

export type StepAction = keyof typeof WORDS

export const STEPS: Record<StepAction, Words> = WORDS

// SAFETY: Object.keys of a const object lists exactly its keys.
export const STEP_ACTIONS = Object.keys(WORDS) as StepAction[]
