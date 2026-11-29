// Builds the app checker (src/worker/app/checker/worker.ts) into one module, for the project to
// load into a Dynamic Worker (src/worker/checker.ts). Its WebAssembly stays out: the project
// passes the modules it already has.
import { build } from "esbuild"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
const OUT = join(ROOT, "src/worker/app/checker/generated")
const FILE = join(OUT, "checker.json")

// ESLint requires node:path, which a module can only import; nothing else is required.
const REQUIRE = `import * as nodePath from "node:path"; const require = (name) => { if (name === "node:path" || name === "path") return nodePath; throw new Error("Can't require " + name) };`

const result = await build({
  entryPoints: [join(ROOT, "src/worker/app/checker/worker.ts")],
  bundle: true,
  format: "esm",
  platform: "browser",
  conditions: ["workerd", "worker", "browser"],
  minify: true,
  write: false,
  logLevel: "error",
  external: ["node:*", "cloudflare:*"],
  banner: { js: REQUIRE },
  plugins: [
    {
      name: "wasm",
      setup(build) {
        build.onResolve({ filter: /\.wasm\?module$/ }, (args) => ({ path: args.path.includes("yuku") ? "./yuku.wasm" : "./tsrs.wasm", external: true }))
      },
    },
  ],
})

const [output] = result.outputFiles

if (output === undefined) throw new Error("esbuild wrote nothing")

const code = output.text
const id = createHash("sha256").update(code).digest("hex").slice(0, 12)
const text = JSON.stringify({ id, code })

if (!existsSync(FILE) || readFileSync(FILE, "utf8") !== text) {
  mkdirSync(OUT, { recursive: true })
  writeFileSync(FILE, text)
}

console.log(`checker: ${id}`)
