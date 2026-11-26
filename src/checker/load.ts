// TypeScript decides once, as it loads, whether it runs in Node: `process` and `require` exist
// here (nodejs_compat), so it would use Node's file system and crash on `__filename`. With
// `process.browser` set it takes the host-provided system instead, which the checker supplies.
// Set only while the checker loads, which is when TypeScript decides.
export async function loadChecker(): Promise<typeof import("./index")> {
  // SAFETY: `browser` is an optional flag on Node's process, absent from its type.
  const env = process as NodeJS.Process & { browser?: boolean }
  const before = env.browser
  env.browser = true

  try {
    return await import("./index")
  } finally {
    env.browser = before
  }
}
