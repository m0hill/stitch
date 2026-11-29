// Builds the app checker (src/worker/app/checker) into the modules of the Dynamic Worker it runs
// in. Its WebAssembly stays out of the bundle: the generated module imports each file, so the
// project's own bundler compiles them once.
import { build } from "esbuild"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
const CHECKER = join(ROOT, "src/worker/app/checker")
const OUT = join(CHECKER, "generated")

// ESLint requires node:path, which a module can only import; nothing else is required.
const REQUIRE = `import * as nodePath from "node:path"; const require = (name) => { if (name === "node:path" || name === "path") return nodePath; throw new Error("Can't require " + name) };`

const wasm = new Map<string, string>()

const result = await build({
  entryPoints: [join(CHECKER, "index.ts")],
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
        build.onResolve({ filter: /\.wasm\?module$/ }, async ({ path, resolveDir, kind }) => {
          const file = (await build.resolve(path.replace(/\?module$/, ""), { resolveDir, kind })).path
          const name = basename(file)

          if (wasm.has(name) && wasm.get(name) !== file) throw new Error(`Two WebAssembly files are named ${name}`)
          wasm.set(name, file)

          return { path: `./${name}`, external: true }
        })
      },
    },
  ],
})

const [output] = result.outputFiles

if (output === undefined) throw new Error("esbuild wrote nothing")

const code = output.text

// The loader keeps a worker by its name, so the name changes with any of its modules.
const hash = createHash("sha256").update(code)

for (const file of wasm.values()) hash.update(readFileSync(file))

const id = hash.digest("hex").slice(0, 12)
const imports = [...wasm].map(([name, file], index) => ({ name, binding: `wasm${index}`, from: `${relative(OUT, file)}?module` }))

const FILE = join(OUT, "modules.ts")

const text = [
  ...imports.map(({ binding, from }) => `import ${binding} from ${JSON.stringify(from)}`),
  "",
  `export const ID = ${JSON.stringify(id)}`,
  `export const MAIN = "checker.js"`,
  `export const MODULES = { [MAIN]: ${JSON.stringify(code)}, ${imports.map(({ name, binding }) => `${JSON.stringify(name)}: ${binding}`).join(", ")} }`,
  "",
].join("\n")

// Rewritten only on a change, so Vite doesn't reload for nothing.
if (!existsSync(FILE) || readFileSync(FILE, "utf8") !== text) {
  mkdirSync(OUT, { recursive: true })
  writeFileSync(FILE, text)
}

console.log(`checker: ${id}`)
