import { defineTool, section, type ToolRegistration } from "@earendil-works/pi-durable"
import { obj, oneOf } from "@earendil-works/pi-schema"

// Skills (skills/<name>/SKILL.md, described in skills/README.md), bundled at build time. The
// prompt lists them and the `skill` tool loads one; with none, both are left out.

type Skill = { name: string; description: string; body: string }

const FILES = import.meta.glob<string>("./skills/*/SKILL.md", { query: "?raw", import: "default", eager: true })

const SKILLS: readonly Skill[] = Object.entries(FILES).map(([path, text]) => parseSkill(path, text))

// Bundled files: a malformed one should fail the build's first start, not reach the agent.
function parseSkill(path: string, text: string): Skill {
  const name = path.split("/").at(-2) ?? path
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text.replaceAll("\r\n", "\n"))
  const description = match?.[1]?.match(/^description:\s*(.+)$/m)?.[1]?.trim()
  const body = match?.[2]?.trim()

  if (description === undefined || body === undefined || body === "") {
    throw new Error(`${path} needs a front matter "description:" line and a body (see skills/README.md).`)
  }

  return { name, description, body }
}

export const SKILL_TOOL = "skill"

export const skillsSection = section("skills", () =>
  SKILLS.length === 0
    ? undefined
    : `Skills hold instructions for particular kinds of work. Before starting work one covers, load it with the skill tool:\n\n${SKILLS.map((skill) => `- ${skill.name}: ${skill.description}`).join("\n")}`,
)

export const skillTools = (): ToolRegistration[] =>
  SKILLS.length === 0
    ? []
    : [
        defineTool({
          name: SKILL_TOOL,
          description: "Load a skill's instructions by name.",
          parameters: obj({ name: oneOf(SKILLS.map((skill) => skill.name)) }, { open: true }),
          execute: async ({ name }) => {
            const skill = SKILLS.find((candidate) => candidate.name === name)

            return { output: [{ type: "text", text: skill?.body ?? `No skill named ${name}.` }] }
          },
        }),
      ]
