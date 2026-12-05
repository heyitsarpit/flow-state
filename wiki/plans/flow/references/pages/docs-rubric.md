---
page docs-rubric
description Quality rubric (21-point scale), 4 Hydrogen review angles, and 3-second blind screenshot interviews.
---
# Docs quality rubric (dev only)

**Bottom line:** every docs page is written for a TypeScript + React developer seeing Flow State for the first time,
while keeping upfront contracts and verbatim runnable proofs accessible for AI agents. Site structure, sidebar
budgets, 6-part page anatomy, three-tier Effect rules, Bank examples, and Card kit specs live in @page.docs-site-plan
(@page.docs-site-plan#thesis, @page.docs-site-plan#exact-guide-count-and-sidebar-budget,
@page.docs-site-plan#one-canonical-domain, @page.docs-site-plan#six-part-page-anatomy,
@page.docs-site-plan#tone-and-code-rules, @page.docs-site-plan#effect-in-three-tiers,
@page.docs-site-plan#for-ai-readers, @page.docs-site-plan#vocs-features, @page.docs-site-plan#budget, and
@page.docs-site-plan#53-card-kit). Four parallel Hydrogen reviewers score each page on seven 0–3 criteria (max 21) and
return `file:line` findings. Once scores reach `>= 18/21` with zero `0`s, fresh Hydrogen agents undergo blind
comprehension interviews—including a **3-second single-click screenshot test** on interactive illustrations—using
only the docs.

- **Vocs components & AI output** [decided: user 2026-12-04]: every review checks that guides use native Vocs 2.12
  `Callout`, `CodeGroup`, `Steps`, `Terminal`, and `FileTree` instead of raw blockquotes or duplicated code fences, and
  emit clean `markdown.output` text summaries (@page.docs-site-plan#vocs-features).

## Review rubric (0–3 per criterion, max 21) [proposed: agent lead 2026-12-04]

Inspired by `react.dev/learn`, `react.dev/reference/react`, `effect.website/docs/v4/api`, and `visual-effect`.

1. **Fresh-eyes & 3-tier Effect** (@page.docs-site-plan#effect-in-three-tiers):
   - **0 (Fails):** Effect prerequisite banner present, or insider/Effect jargon dumped unexplained.
   - **1 (Weak):** most terms glossed, but 3+ concepts assume prior context or miss collapsed Effect notes.
   - **2 (Good):** zero Effect banner; Tier 1 one-line gloss + link on first use; at most 1–2 minor jumps.
   - **3 (Strong):** every concept earned by UI problem first; clean 3-tier Effect glossing; zero internal jargon
     (`"owed ending"`).
2. **Thesis, Bank & 3s visuals** (@page.docs-site-plan#thesis, @page.docs-site-plan#budget):
   - **0 (Fails):** problem buried; illustration fails 3s screenshot test or keeps legends, tiles, logs, or
     Play/Pause/Step.
   - **1 (Weak):** hook present, but domain drifts, uses `↻`, or card has `> 3` elements or extra controls.
   - **2 (Good):** typed-endings thesis up front; Bank default; card obeys `<= 3` elements, 1 control + Reset, `✓`.
   - **3 (Strong):** opening nails replaced `useState`/`useMutation` pattern; post-click screenshot passes 3s caption
     test effortlessly.
3. **Prose & API cleanliness** (@page.docs-site-plan#tone-and-code-rules):
   - **0 (Fails):** sentences pack 3+ API names or dump full API catalog inline instead of teaching common 20%.
   - **1 (Weak):** multiple sections read like an API index or break present-tense / 2nd-person voice.
   - **2 (Good):** plain English, bug before mechanism, `<= 2` API names/sentence across nearly all prose.
   - **3 (Strong):** thoughtful peer tone (`react.dev/learn`), `<= 2` API names/sentence, common 20% taught deeply, rest
     linked to Reference.
4. **Code exposition & pacing** (@page.docs-site-plan#one-canonical-domain, @page.docs-site-plan#tone-and-code-rules):
   - **0 (Fails):** blocks `> 20` lines, test scaffolding (`runRules: []`, `assert.equal`), golfed names (`b`/`e`/`m`),
     or broken first block.
   - **1 (Weak):** missing section-start imports, `"Show setup"` missing on repeats, or `> 15`-line first example.
   - **2 (Good):** self-contained `<= 15`-line opener; `<= 20`-line blocks, real Bank names, 1 highlight, `// →`
     results.
   - **3 (Strong):** reads like `react.dev`: natural Bank names, clean imports, string durations early, `// →`
     outputs, zero test clutter.
5. **Page anatomy & readability** (@page.docs-site-plan#six-part-page-anatomy,
   @page.docs-site-plan#vocs-features):
   - **0 (Fails):** missing 6-part anatomy, keeps `"In this guide, you will learn:"` box, or raw CLI walls outside
     `<details>`.
   - **1 (Weak):** formulaic labels, API-noun headings instead of reader goals / symptoms, or raw blockquotes /
     duplicated fences where `Callout`, `CodeGroup`, `Steps`, `Terminal`, or `FileTree` fit.
   - **2 (Good):** 6-part rhythm (Hook, Visual, collapsed `At a glance`, goal tasks, symptom `Pitfalls`, `Recap` +
     file), using native Vocs components cleanly.
   - **3 (Strong):** effortless human pacing (`/` honored as comprehensive one-pager), crisp Vocs directives and
     `<details>` CLI blocks, verbatim runnable file.
6. **Accuracy, caveats & AI readiness** (@page.docs-site-plan#for-ai-readers):
   - **0 (Fails):** invents unbuilt APIs (`Story.machine.setContext`, `advance({ next: { key } })`, `entity.match`) or
     omits critical limits.
   - **1 (Weak):** accurate core APIs, but omits @task.V3.T171 experimental note, v1 persistence limits, or
     `At a glance` contracts.
   - **2 (Good):** 100% built v3 APIs; accurate @task.V3.T171 / v1 persistence caveats; upfront contracts + runnable
     file + `markdown.output` card summary present.
   - **3 (Strong):** verified against `packages/flow-state-v3` & `apps/docs/examples/`; clear human & `Plugins.llms`
     (`/llms.txt`, `/llms-full.txt`, `.md`) + `markdown.output` serialization with zero drift.
7. **Site fit, scope & handoff** (@page.docs-site-plan#exact-guide-count-and-sidebar-budget):
   - **0 (Fails):** breaks sidebar budget (`<= 13` / `<= 19` / `<= 18`), mixes `> 1` domain/page, or dumps advanced
     features early.
   - **1 (Weak):** minor domain/scope creep or missing inline cross-links / `/reference/*` links.
   - **2 (Good):** right altitude (`/` one-pager; early guides hold advanced APIs); `<= 1` domain/page; clean handoff.
   - **3 (Strong):** exact right altitude per route, tight 6-group sidebar fit, seamless inline cross-links and
     Reference links.

## Four review angles (parallel Hydrogen sidecars) [proposed: agent lead 2026-12-04]

1. **Fresh-eyes reader & 3s visual tester** (Criteria 1 & 2): verify zero Effect prerequisite banner, check 3-tier
   Effect glossing (Tier 1 inline 1-line gloss + link, Tier 2 collapsed `"Effect note"`, Tier 3 link-only), confirm
   replaced `useState`/`useEffect`/`useMutation` code appears before Flow where relevant, and run the **3-second
   single-click screenshot acceptance test** on illustrations (fresh reader shown post-click screenshot states the
   caption within ~3s; flag any `> 3` elements, `> 1` action control + Reset, `↻` instead of `✓`, or any
   `DiagramLegend`, `StateTile` grid, attempt log, raw `WriteRow`, manual server button, `ModeSegmented` switcher, or
   `Play/Pause/Step`).
2. **Page anatomy & prose editor** (Criteria 3 & 5): verify the **6-part page anatomy** (Hook -> Illustration ->
   collapsed `At a glance` -> goal-titled Task sections -> symptom-headed Pitfalls -> `Recap` + Next/Reference +
   collapsed verbatim runnable file; flag any `"In this guide, you will learn"` box), confirm guides use native Vocs
   `Callout`, `CodeGroup`, `Steps`, `Terminal`, and `FileTree` instead of raw blockquotes or duplicated code fences
   (@page.docs-site-plan#vocs-features), enforce `<= 2` API names per sentence, 2nd-person/present-tense/
   contractions/1-idea-per-paragraph voice, bug-before-mechanism order, `<details>` CLI outputs, common-20% depth (rest
   linked to Reference), and `/` honoring @page.docs-site-plan#home-page-one-pager.
3. **Code exposition & Bank domain reviewer** (Criterion 4): verify self-contained `<= 15`-line opening example with
   imports, all code blocks `<= 20` lines, canonical `apps/docs/examples/bank/` names (`<= 1` domain/page, no
   `b`/`e`/`m` abbreviations), imports on each section's first block, single highlighted idea, results as `// →`
   comments, string durations (`"3 seconds"`) in early guides, `"Show setup"` collapse for repeated setup, and zero
   `runRules: []`, `assert.equal`, or internal jargon (`"owed ending"`).
4. **v3 accuracy, AI-readability & site-fit auditor** (Criteria 6 & 7): verify every snippet against
   `packages/flow-state-v3` and `apps/docs/examples/` (flag unbuilt `Story.machine.setContext`,
   `advance({ next: { key } })`, `entity.match`, and stale `guideLink` entries or titles in
   code:apps/docs/scripts/reference.ts#conceptRoutes), verify @task.V3.T171 experimental/evolving notes on
   `Entities & Domains` and shipped v1 single-writer / second-tab-unpersisted limits (@plan.Persistence.O7,
   @task.V3.T27) on `Persistence`, check **AI-readability** (self-contained first example + `At a glance` contracts +
   collapsed verbatim runnable proof + clean `markdown.output` card serialization for `Plugins.llms` `/llms.txt` /
   `/llms-full.txt` / `.md` in code:apps/docs/vocs.config.ts), and verify sidebar budgets (`<= 13` / `<= 19` / `<= 18`),
   `redirects` for renamed routes, inline cross-links, and progressive disclosure.

## Blind comprehension & 3-second screenshot interviews

After page scores reach `>= 18/21` with zero `0`s:

1. **3-second illustration check** [decided: user 2026-12-04]: hand fresh Hydrogen agents a single post-click
   screenshot of an illustration (with no surrounding prose) and ask what happened; they must echo the card's caption
   sentence within ~3 seconds (@page.docs-site-plan#acceptance-test).
2. **End-to-end doc check** [proposed: agent lead 2026-12-04]: hand fresh Hydrogen agents only the docs (plus
   `/llms.txt` / `/llms-full.txt` when testing AI navigation) and verify they can explain Flow State's mental model,
   locate the right guide/API, and implement a Bank feature whose Story passes without hitting unexplained gaps.
