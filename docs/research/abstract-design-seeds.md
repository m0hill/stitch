# Abstract design seeds for a small builder model

Question: what kind of random seed best pushes a small, cheap model (Luna) away from the average "generated app" and toward varied, good UI?

Context, when this was researched: `src/worker/direction.ts` (since removed) dealt a theme (6 colors and 2 fonts, written into `index.html` by code), a discipline sentence, a shape style and a signature element. In evals, variety came out mostly as color. Layouts and copy still converge.

Researched 2026-11-27. "Evidence" means a measured result in a paper. "Practice" means a tool's or practitioner's documented approach, with no measurement behind it.

## Summary

1. **Our result matches the literature.** Generative UI tools converge in layout and visual organisation but vary more in color ([Imteyaz et al., *Design Theater*, AIES 2026](https://arxiv.org/abs/2607.22928)). LLM UI designs are much less distinct than human ones and change little when the product domain changes ([Design Creativity Bench, 2026](https://arxiv.org/abs/2610.11539)). A theme seed varies the axis that already varies. **The seed has to carry structure (layout) and voice (copy) as well as color.**
2. **"Abstract" should mean abstract in origin, concrete in its rules.** A mood ("warm but precise") gets mapped back to the model's default rendering of that mood. A named object gets worn as a costume. What works in practice is a set of rules the model can follow with nothing it could depict. Impeccable rejects concepts that are "abstract mood with no graspable grammar" (see section 3).
3. **Small models gain least from self-diversifying prompts, so the randomness should stay in code.** Verbalized Sampling's diversity gains were 1.5 to 2 times larger on big models than on small ones ([Zhang et al. 2025](https://arxiv.org/html/2510.01171)). Persona effects on diversity were also larger in bigger models ([Kambhatla et al., EMNLP Findings 2025](https://arxiv.org/abs/2505.17390)). Our dealer already works this way; the open question is what to deal.

## 1. Research on diversity and mode collapse

### Why outputs collapse

- **Typicality bias.** [Verbalized Sampling (Zhang et al., 2025)](https://arxiv.org/abs/2510.01171): people rating preference data favour familiar text, so alignment sharpens the model onto typical outputs. The fix asks for several responses with their probabilities. *Measured:* 1 minus the mean pairwise embedding cosine, plus ROUGE-L. Diversity rose 1.6 to 2.1 times on creative writing, and human-rated quality rose 25.7%. Larger models gained 1.5 to 2 times more than GPT-4.1-mini and Gemini-2.5-Flash ([HTML](https://arxiv.org/html/2510.01171)). *Strength:* good, but text only.
- **RLHF reduces diversity.** "RLHF significantly reduces output diversity compared to SFT across a variety of measures" ([Kirk et al. 2024](https://arxiv.org/abs/2310.06452)). *Strength:* strong.
- **Models collapse onto each other.** [Artificial Hivemind (NeurIPS 2025 D&B)](https://arxiv.org/abs/2510.22954) found pronounced intra-model repetition and inter-model homogeneity on 26K real open-ended queries. On creativity tests, "LLM responses are much more similar to other LLM responses than human responses are to each other" ([Wenger & Kenett 2025](https://arxiv.org/abs/2501.19361)). Switching models won't escape the average look.

### Homogenization of creative output

- [Doshi & Hauser (Science Advances 2024)](https://arxiv.org/abs/2312.00506): in an online writing experiment, AI ideas made individual stories better rated, but the stories were more similar to each other. *Strength:* strong (a randomised experiment).
- [Anderson, Shah & Kreminski (C&C 2024)](https://arxiv.org/abs/2402.01536), with 36 participants: ideas from different users were less semantically distinct with ChatGPT than with the **Oblique Strategies** deck, the control condition ([§3.2.2](https://arxiv.org/html/2402.01536v2)). It is small, but it is the only measured comparison involving Oblique Strategies.

### Seeding to fix it

- **Random-word injection.** In TinyStories ([Eldan & Li 2023, §2](https://arxiv.org/abs/2305.07759)), high temperature "will still produce a very repetitive dataset." Each prompt therefore required a random verb, noun and adjective (from about 1,500 words) plus random story features, which "greatly increases the diversity." *Strength:* worked at scale, but no ablation. It is the ancestor of our dealer.
- **Sample attributes, let the model render.** [Mine-Sample-Render (2026)](https://arxiv.org/abs/2610.21185) samples configurations from a categorical schema and uses the model only as a renderer, including for webpages. It reports better diversity; the abstract gives no figures. [SimpleStrat (2024)](https://arxiv.org/abs/2410.09038) randomly picks one stratum of the answer space and beat temperature on coverage. Both support dealing independent categorical axes in code.
- **Personas.** Persona prompting raised lexical diversity, mostly in bigger models, and fine-grained detail added little over a length cutoff ([Kambhatla et al. 2025](https://arxiv.org/abs/2505.17390)). Deliberately spread-out persona sets raised diversity by 78.8% over task-only prompting and beat random personas ([Moon et al. 2026](https://arxiv.org/abs/2609.30492)).
- **Plan first.** In GPT-4 ideation, chain-of-thought gave the most diverse idea pools of the prompts tried ([Meincke, Mollick & Terwiesch 2024](https://arxiv.org/abs/2402.01727)).

### UI-specific

- [Design Creativity Bench (2026)](https://arxiv.org/html/2610.11539) embeds DOM-segment screenshots (Gemini Embedding plus UIClip, projected to ignore theme and copy) and weights composition 90%, color 10%. Originality was 0.592 between models versus 0.764 human–model. Creative range (the same goal in two domains) was 0.581 versus 0.902 for humans. Appropriateness was over 90% for all models. No diversity prompting was tried. *Strength:* the best UI measurement available. It shows the gap is structural.
- [Design Theater (Imteyaz et al.)](https://arxiv.org/abs/2607.22928): 120 interfaces from 5 tools on 24 tasks. Tools "converge in visual appearance and layout organization, with greater variation in color choices." About 25% of stated design rationale never reaches the code, so check the output, not the plan. (I read the abstract only.)

**Not found:** any controlled study of which *kind* of seed best diversifies generated UI. Seed choice below is inference from text studies plus practice.

## 2. Creative-design practice (practice, not evidence)

- **Oblique Strategies** (Eno and Schmidt, 1975): over a hundred "worthwhile dilemmas," drawn at random to break a habit ([Nelson-Atkins record](https://art.nelson-atkins.org/objects/13818/oblique-strategies-one-hundred-worthwhile-dilemmas)). The cards are procedures, not images, so there is nothing to wear as a costume. The only measured evidence is Anderson et al. above.
- **Constraints.** Requiring a given noun in a short rhyme raised rated creativity ([Haught-Tromp 2017](https://doi.org/10.1037/aca0000061)). The paper supports a **preclude–promote** pairing: one constraint says what to avoid, another what to reach for. *Strength:* small human lab studies. It maps onto our checker (preclude) plus seed (promote).
- **Mood boards and tension briefs** ("warm but precise") are agency practice; I found no measurement. Impeccable warns: "If a block reads like a mood, the direction is not decided yet" ([new-work.md](https://github.com/pbakaus/impeccable/blob/main/skill/reference/new-work.md)).
- **Design movements.**
  - *For:* a name stands for a whole grammar. Lovable says "Naming a style direction is the fastest way to escape the default-UI look" ([docs](https://docs.lovable.dev/features/design-guidance.md)).
  - *Against:* each movement has one default rendition, so "Swiss" comes back as the same Swiss every time. The set is small and famous, and it invites pastiche. Anthropic already lists a hairline broadsheet layout as a generated cliché ([SKILL.md](https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md)).
  - *Verdict:* deal the rules without the name.

## 3. What existing tools do

- **Impeccable** ([new-work-world.md](https://github.com/pbakaus/impeccable/blob/main/skill/reference/new-work-world.md)) is the most developed system for this:
  - The model first names the rut, "the page this category always ships and its predictable opposite," and keeps both out of its candidates.
  - It derives seven concrete worlds from the audience's culture, spanning at least three material families. A `concept-seed` script then assigns one direction and deals challengers, because "the roll is what keeps every run from converging on the category default."
  - The catalog rejects "a single prop with no system behind it" and "abstract mood with no graspable grammar" ([fixture](https://github.com/pbakaus/impeccable/blob/main/tests/fixtures/concept-catalog/concept-ingredients.json)).
  - A *separate* composition catalog deals structures that must survive "the wireframe test" in any visual identity ([fixture](https://github.com/pbakaus/impeccable/blob/main/tests/fixtures/concept-catalog/composition-ingredients.json)).
  - On working tools, the world "lends four things and only these: type, palette, density, and one signature move. It never supplies the layout, the navigation model, or the controls." Variants differ instead in the navigation model, how work areas divide the screen, which data leads, and density ([mode-operate.md](https://github.com/pbakaus/impeccable/blob/main/skill/reference/mode-operate.md)).
  - It picks a color *strategy* before colors: Restrained, Committed, Full palette or Drenched ([new-work.md](https://github.com/pbakaus/impeccable/blob/main/skill/reference/new-work.md)).
- **Anthropic.** The blog names the cause "distributional convergence." It admits the model still converges "on common choices (Space Grotesk, for example) across generations" when told to vary ([blog](https://claude.com/blog/improving-frontend-design-through-skills)). The current skill lists five clusters of generated looks and requires a layout plan reviewed against "the generic default you would produce for any similar page" before coding ([SKILL.md](https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md)).
- **v0** is shadcn/ui plus token overrides, and is "specifically trained on the default implementations" ([docs](https://v0.app/docs/design-systems)). **Lovable** uses named styles and asks what impression the app should give ([docs](https://docs.lovable.dev/features/design-guidance.md)). **Bolt** offers preloaded Chakra, Material UI or shadcn systems ([docs](https://support.bolt.new/building/design-system/introduction)). **Google Stitch** offers variants, palettes on request, feeling-based input and DESIGN.md ([blog](https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-ai-ui-design/)). None of them documents seeding.

**Takeaway:** only Impeccable deals randomness on purpose, and it deals **structure separately from skin**.

## 4. Seed designs to A/B test

All keep the current theme in code (it already does color well) unless noted, and all keep the preclude half in `look.ts`. Each is one `section("direction")` replacement.

### S1. Structure deal ("staging")

**Dealt** (four lists, one from each):
- **Navigation:** top bar · left rail · bottom tabs · no nav, one scrolling page · command bar first · tabs inside a single card · step-by-step wizard · split list/detail
- **What leads:** the one number · today's single next action · the full history · a big input · a comparison · a calendar/timeline · a picture of state (a map, a grid of cells) · a sentence summarising state
- **Density:** one thing per screen · airy · moderate · dense table-like
- **Reading path:** top to bottom · left to right · centre outward · zoom: overview first, then drill in · a sequence of full screens

**Code:** theme as now; discipline, shapes and signature dropped.

**Prompt:** "Organise the app like this: navigation is {nav}; the first thing on screen is {lead}; density is {density}; people read it {path}. Before writing code, draw the first screen as a 6-line ASCII wireframe that follows these four rules, then build that."

**Why:** the evidence says layout is what converges ([Design Theater](https://arxiv.org/abs/2607.22928), [DCB](https://arxiv.org/html/2610.11539)). Impeccable's Operate variants vary exactly these axes, and its composition catalog is dealt apart from the look. The wireframe step is the plan pass that [Meincke et al.](https://arxiv.org/abs/2402.01727) and the Anthropic skill rely on.

**Risk:** a bad fit (a wizard for an expense log). Allow a swap "for something equally far from a header plus card grid." The look could also stay generic inside a new structure.

### S2. Dials (numeric axes, MSR-style)

**Dealt:**
- **Color strategy:** restrained · committed (accent covers ⅓ of the screen) · full (all 6 colors in roles) · drenched (the page is the accent)
- **Scale contrast:** largest text is 2× / 4× / 8× / 12× body
- **Regions on first screen:** 1 / 2 / 3 / 5
- **Symmetry:** centred / left-hung / off-centre
- **Corner radius:** 0 / 4px / 16px / full
- **Edge treatment:** borders / tints / shadows / nothing
- **Whitespace:** tight / even / one huge gap
- **Motion:** none / one entrance / responsive only

**Code:** theme, with color strategy enforced in the prompt. Optionally lint radius and scale from classes.

**Prompt:** a compact spec table: "Color strategy: drenched. Largest text: 8× body. Regions on first screen: 2. Symmetry: left-hung. Radius: 0. Edges: tints only. Whitespace: one huge gap. Motion: one entrance."

**Why:** small models follow specs better than they choose (the existing comment in `direction.ts`). Numbers can't be worn as a costume and are checkable. This follows sample-then-render ([MSR](https://arxiv.org/abs/2610.21185)) and [Impeccable's color strategies](https://github.com/pbakaus/impeccable/blob/main/skill/reference/new-work.md).

**Risk:** combinations that don't cohere, and "correct but dull." There is nothing semantic to make it memorable.

### S3. Tension pair, compiled to rules

**Dealt:** two poles from different lists, for example warm · precise · loud · hushed · playful · austere · dense · generous · old · urgent · patient · handmade · engineered · formal · candid. Each pole comes with 2 pre-written rules. For example, *precise:* "align everything to one 8px grid; numbers in tabular figures." *Warm:* "the accent fills large areas, not lines; corners 12px or more."

**Code:** theme, plus the rule table, so the model never invents its own reading of an adjective.

**Prompt:** "This app is {A} but {B}. {A} means: {rules}. {B} means: {rules}. Where they pull apart, let the tension show."

**Why:** tension briefs are standard brand practice and fit preclude–promote ([Haught-Tromp 2017](https://doi.org/10.1037/aca0000061)). Compiling adjectives into rules avoids Impeccable's "mood with no grammar."

**Risk:** without the table it collapses to the default rendering of each mood. With it, it is close to the current discipline list.

### S4. Oblique card (procedural)

**Dealt:** one card from about 30 design-adapted procedures. Examples:
- "Make the most important thing the only thing on the first screen."
- "Put the action where the result appears."
- "Use the space you'd normally leave empty."
- "Remove the container; let alignment group things."
- "Show the state before the controls."
- "Make one element far too big."
- "Reverse the usual order."
- "Let the empty state be the main design."
- "Everything aligns to one line."
- "Show time as space."

**Code:** theme, plus S1's density.

**Prompt:** "Before you design, apply this rule to the whole app: '{card}'. Name in one line where it changed your layout."

**Why:** procedures carry no object to wear. The deck kept ideas more distinct than ChatGPT did ([Anderson et al.](https://arxiv.org/abs/2402.01536)).

**Risk:** vague cards get ignored by a small model, so require the one-line report, then check that the screen actually changed (the [Design Theater](https://arxiv.org/abs/2607.22928) gap).

### S5. Voice deal (copy)

**Dealt:**
- **Speaker:** a coach · a ledger · a friend texting · a field guide · a scoreboard · a quiet librarian · a radio host · a recipe card · a referee · a ship's log
- **Sentence habit:** verbs first · numbers first · questions · one word labels · second person, present tense
- **Length cap:** ≤4 / ≤8 / ≤14 words per line

**Code:** theme plus the existing stock-phrase checker.

**Prompt:** "All words in the app are spoken by {speaker}: {habit}, at most {cap} words a line. Use the subject's own nouns. Never describe the speaker or decorate the UI with them."

**Why:** copy sameness is untouched by the current seed. Coarse personas raise lexical diversity ([Kambhatla et al.](https://arxiv.org/abs/2505.17390)), a length cutoff helps by itself, and spread-out persona sets beat random ones ([Moon et al.](https://arxiv.org/abs/2609.30492)).

**Risk:** a costume in the copy ("Ahoy, expenses!"), and persona gains are smaller in small models.

### S6. Abstract word triple (TinyStories-style)

**Dealt:** one verb, one quality and one relation from abstract lists:
- **Verbs:** fold · stack · drift · weigh · sort · bloom · tally · nest · thread · tilt
- **Qualities:** brittle · dense · bright · slow · loose · heavy · crisp · spare
- **Relations:** inside · beside · beneath · ahead · around · between

**Code:** theme.

**Prompt:** "Three words shape this app's structure and motion, not its pictures: {verb}, {quality}, {relation}. Say in one line each how they change layout, motion and copy; don't draw or name them."

**Why:** [TinyStories](https://arxiv.org/abs/2305.07759) shows that combining random words forces spread. These words have no object, which avoids last round's literal costume.

**Risk:** the model ignores the words, or illustrates them anyway (a leaf for "bloom"). It has the least grammar of the seven.

### S7. Movement rules, unnamed

**Dealt:** the rules of one of about 10 movements, without the name. For Swiss: "flush-left ragged-right, asymmetric 12-column grid, scale contrast over color." The others are Bauhaus, Memphis, De Stijl, Constructivist, Brutalist web, Op-art, Mid-century catalogue, Arts and Crafts and Ukiyo-e, each written as 2–3 rules.

**Code:** a palette per movement instead of the theme. This tests whether a coherent grammar beats a separate theme.

**Why:** a named style is a dense grammar ([Lovable](https://docs.lovable.dev/features/design-guidance.md)); withholding the name avoids the default rendition.

**Risk:** pastiche, and overlap with the current disciplines.

## 5. Test order and measures

**Order:**
1. **S1 vs current.** Tests the main hypothesis, that structure is the gap.
2. **S1+S5.** Adds copy.
3. **S2 vs S4 on top of S1+S5.** Spec dials against a procedural card.
4. **S3, S6 and S7** only if 1–3 plateau.

Change one thing per round. Raise the repeat count: 3 habit trackers is too few to see a distribution. Run **8 habit trackers plus the 3 one-off apps**. A cheap model makes this affordable.

**Already measured:** cost, look-check counts, screenshots.

**Add, cheap and automatic** (pairwise across same-brief apps, so lower similarity is better, alongside a quality floor):
- **Layout sameness:**
  - **Block map:** in the screenshot run, rasterise the bounding boxes of visible elements with an area above 2% onto a 24×16 grid, at desktop and phone sizes. Take the mean pairwise IoU. (DCB weights structure at 90%.)
  - **Blurred-screenshot hash:** grayscale plus heavy blur to remove text and color, then pHash or SSIM.
  - **Structure tokens:** the Jaccard of layout-class sets (`grid-cols-*`, `flex-col`, `max-w-*`, `sticky`, `aside`, `nav`, `table`), plus a card-kit index: the count of repeated rounded boxes with a shadow or border.
  - **Default-layout flag:** header, then heading, then card grid, read from the first 3 large blocks.
- **Copy sameness:** from the visible text, compute:
  - distinct-2/3 and self-BLEU;
  - pairwise embedding cosine of headings and button labels (the [VS metric](https://arxiv.org/html/2510.01171));
  - n-grams shared by 3 or more apps, fed back into `STOCK`.
- **Seed adherence** (the [Design Theater](https://arxiv.org/abs/2607.22928) gap): read the dealt values back from the DOM, such as nav position, region count, font-size ratio and radius.
- **Quality floor:** look-check counts, plus a cheap judge per screenshot: "Could someone do {task} from this? 1–5." Add a seed-guessing probe: given the screenshot, the judge picks which of the dealt seeds produced it. High accuracy means the seed shows.
