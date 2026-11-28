// Builds the template's packages (src/worker/app/packages/template.json) ahead of time, so an app
// made from the template needs nothing from the internet and Stitch never bundles at runtime. Run
// before Vite (pnpm dev, pnpm build); writes src/worker/app/packages/generated/, which
// packages.ts reads. Skips the work when the template's packages haven't changed.
import { build, stop, type BuildOptions } from "esbuild"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { DECLARATION, KINDS, NODE_MODULES, packageName, TARGET, type Built, type Kind, type Side } from "../src/worker/app/packages/prebuilt.ts"

/** generated/index.json: the build's id, a hash of template.json and the code that builds it. */
type BuildIndex = { id: string }

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
const TEMPLATE = join(ROOT, "src/worker/app/packages/template.json")
const OUT = join(ROOT, "src/worker/app/packages/generated")

type Manifest = {
  dependencies: Record<string, string>
  devDependencies: Record<string, string>
  /** What each side gets: "react" alone, or "react/*" for every entry the package exports. */
  entries: Record<Side, string[]>
}

type PackageJson = { type?: string; module?: string; exports?: unknown }

const BUILDS: Record<Kind, { side: Side; options: BuildOptions }> = {
  "page-development": {
    side: "page",
    options: { platform: "browser", conditions: ["browser", "import"], define: { "process.env.NODE_ENV": '"development"' } },
  },
  "page-production": {
    side: "page",
    options: { platform: "browser", conditions: ["browser", "import"], define: { "process.env.NODE_ENV": '"production"' }, minify: true },
  },
  server: {
    side: "server",
    options: { platform: "neutral", conditions: ["workerd", "worker", "import"], mainFields: ["module", "main"], define: { "process.env.NODE_ENV": '"production"' }, minify: true },
  },
}

const template = readFileSync(TEMPLATE, "utf8")
const PREBUILT = fileURLToPath(new URL("../src/worker/app/packages/prebuilt.ts", import.meta.url))
const id = createHash("sha256").update(template).update(readFileSync(fileURLToPath(import.meta.url))).update(readFileSync(PREBUILT)).digest("hex").slice(0, 12)
const INDEX = join(OUT, "index.json")

function builtId(): string | undefined {
  if (!existsSync(INDEX)) return undefined
  // SAFETY: this script wrote it.
  const index = JSON.parse(readFileSync(INDEX, "utf8")) as BuildIndex

  return index.id
}

// npm into a cache folder of its own, so the template's versions never meet Stitch's own.
function install(manifest: Manifest): string {
  const cache = join(ROOT, "node_modules/.cache/stitch-packages")
  const dir = join(cache, id)
  const modules = join(dir, "node_modules")

  if (!existsSync(modules)) {
    rmSync(cache, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true, ...manifest }))
    execFileSync("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts", "--no-package-lock", "--loglevel=error"], { cwd: dir, stdio: "inherit" })
  }

  return modules
}

const readPackage = (modules: string, name: string): PackageJson => JSON.parse(readFileSync(join(modules, name, "package.json"), "utf8"))

// Every entry a package exports ("react", "react/jsx-runtime", "hono/cors"), except patterns and
// non-code files.
function subpaths(modules: string, name: string): string[] {
  const { exports } = readPackage(modules, name)
  const keys = exports instanceof Object && Object.keys(exports).some((key) => key.startsWith(".")) ? Object.keys(exports) : ["."]

  return keys.filter((key) => !key.includes("*") && !/\.(json|css)$/.test(key)).map((key) => (key === "." ? name : `${name}${key.slice(1)}`))
}

const fileName = (specifier: string) => `${specifier.replaceAll("/", "__")}.js`

// What an entry re-exports. A package with only CommonJS (React) has no static exports esbuild
// can pass on, so its names are listed, read by running it here.
function entryCode(modules: string, specifier: string, withDefault: boolean): string {
  const pkg = readPackage(modules, packageName(specifier))
  const esm = pkg.type === "module" || pkg.module !== undefined || JSON.stringify(pkg.exports ?? {}).includes('"import"')
  const quoted = JSON.stringify(specifier)

  if (esm) return `export * from ${quoted}\n${withDefault ? `export { default } from ${quoted}\n` : ""}`
  const names = Object.keys(createRequire(join(modules, "_.js"))(specifier)).filter((key) => /^[A-Za-z_$][\w$]*$/.test(key) && key !== "default")

  return `import m from ${quoted}\nexport default m\nexport const { ${names.join(", ")} } = m\n`
}

const common = (modules: string): BuildOptions => ({ bundle: true, format: "esm", target: TARGET, nodePaths: [modules], logLevel: "silent", write: false })

async function buildKind(modules: string, specifiers: string[], kind: Kind): Promise<Built> {
  const { options } = BUILDS[kind]
  const entries = new Map<string, string>()

  // An entry that doesn't build for this kind (react-dom/server for workerd) is left out: an app
  // importing it is told the package doesn't have it.
  for (const specifier of specifiers) {
    for (const withDefault of [true, false]) {
      const contents = entryCode(modules, specifier, withDefault)
      const ok = await build({ ...common(modules), ...options, stdin: { contents, resolveDir: modules } }).then(() => true, () => false)

      if (ok) {
        entries.set(specifier, contents)
        break
      }
    }
  }

  const dir = join(modules, `.entries-${kind}`)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir)
  const entryPoints: Record<string, string> = {}

  for (const [specifier, contents] of entries) {
    const file = join(dir, fileName(specifier))
    writeFileSync(file, contents)
    entryPoints[fileName(specifier).slice(0, -3)] = file
  }

  // Split, so React is one copy however many entries use it.
  const result = await build({ ...common(modules), ...options, entryPoints, splitting: true, outdir: "/out", chunkNames: "chunk-[hash]", write: false })
  const files = Object.fromEntries(result.outputFiles.map((file) => [relative("/out", file.path), file.text]))

  return { id, specifiers: Object.fromEntries([...entries.keys()].map((specifier) => [specifier, fileName(specifier)])), files }
}

// The declarations the checker reads, by their path in the app ("node_modules/react/index.d.ts").
function typeFiles(modules: string): Map<string, string> {
  const files = new Map<string, string>()

  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)

      if (name.startsWith(".")) continue

      if (statSync(path).isDirectory()) walk(path)
      else if (DECLARATION.test(name)) files.set(`${NODE_MODULES}${relative(modules, path)}`, readFileSync(path, "utf8"))
    }
  }

  walk(modules)

  return files
}

function kb(texts: string[]): string {
  return `${Math.round(texts.reduce((total, text) => total + text.length, 0) / 1024)} KB`
}

async function main(): Promise<void> {
  if (builtId() === id) {
    console.log(`packages: up to date (${id})`)
  } else {
    const manifest: Manifest = JSON.parse(template)
    const modules = install(manifest)
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })

    for (const kind of KINDS) {
      const specifiers = manifest.entries[BUILDS[kind].side].flatMap((entry) => (entry.endsWith("/*") ? subpaths(modules, entry.slice(0, -2)) : [entry]))
      const built = await buildKind(modules, specifiers, kind)
      writeFileSync(join(OUT, `${kind}.json`), JSON.stringify(built))
      console.log(`packages: ${kind}, ${Object.keys(built.specifiers).length} entries, ${kb(Object.values(built.files))}`)
    }

    const types = typeFiles(modules)
    writeFileSync(join(OUT, "types.json"), JSON.stringify(Object.fromEntries(types)))
    writeFileSync(INDEX, JSON.stringify({ id } satisfies BuildIndex))

    console.log(`packages: types, ${types.size} files, ${kb([...types.values()])}; ${id}`)
  }
}

await main()

// esbuild's service would keep the process open.
await stop()
