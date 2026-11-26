# Skills

Instructions the builder loads when a request needs them, such as how to design a landing page. The
system prompt lists each skill's name and description; the `skill` tool returns the rest. Anything
every app needs belongs in `../prompt.ts` instead.

Add one as `<name>/SKILL.md`, where the folder name is the skill's name:

```markdown
---
description: One line saying what it covers and when to load it.
---

The instructions.
```

Skills are bundled into the Worker when it's built, so a new or changed skill takes effect on the
next deploy (or dev server reload).
