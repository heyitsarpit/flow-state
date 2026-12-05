---
proposal docs-articles-and-sources
status superseded agent reviewer 2026-12-05 [@proposal.docs-book]
    proposed agent reviewer 2026-12-05
description Every guide page becomes a standalone article with its own complete example, and every code block links to its source on GitHub at the build's commit.
---
# Docs pages as articles, code linked to GitHub (2026-12-05)

**Bottom line:** each guide page reads as its own article: an abstract, the problem, the idea, one worked example
complete on the page, variations, limits, a summary and a "See also" list. Code stays included from type-checked
proof files, and every block links to that file on GitHub at the commit the site was built from. The Bank becomes the
closing case study, not a prerequisite. `/machines/rules` is the worked example. It extends @proposal.docs-polish-plan
Wave 3 and @proposal.docs-academic-figures.

## 1. Decisions

- **Article template** [decided: user 2026-12-05]: every guide page follows section 2.
- **Examples** [decided: user 2026-12-05]: one small, complete example per page; the Bank is the closing case study.
  A page may use the Bank when it shows every part of the Bank it relies on.
- **Ending** [decided: user 2026-12-05]: "Next: …" and "Explore related…" lines give way to a "See also" list; the
  site's previous and next buttons do navigation.
- **Link target** [decided: user 2026-12-05]: build-time permalinks to the commit the site was built from.
- **Full runnable example** [decided: user 2026-12-05]: the pasted file gives way to a GitHub link to the file and to
  the test that runs it.
- **Fixture apps** [decided: user 2026-12-05]: pages link the fixture apps that use their feature in "See also", and
  an Examples index page lists every fixture app.

## 2. The article template

```
Title
Abstract        one paragraph: the problem, the idea, what the reader can do after
1 The problem   a small failure the reader recognises, in full code
2 The idea      the concept defined once; a term is in italics where it is defined
3 Worked example one machine built up on this page and shown complete at least once
4 Variations    the same machine extended: each further option of the feature
5 Limits        what the feature does not do (today's Pitfalls, said plainly)
6 Summary       three or four sentences
See also        Reference entries, related articles, fixture apps: a references list
```

Rules for every page:

- **Self-contained.** Nothing on the page needs another page to be understood. A term from elsewhere is glossed in
  one clause where it is first used, and linked.
- **Complete code at least once.** No block opens mid-expression (`})).rules(`). Later blocks may be excerpts of the
  complete one.
- **One example per page.** The page does not switch domains halfway.
- **No collapsed boxes.** "At a glance" is already dropped; "Full runnable example" becomes a link (section 3).
- **Figures** follow @proposal.docs-academic-figures (numbered, cited in the prose).

## 3. Code on GitHub

- **Per block.** `scripts/remark-include.ts` already knows each block's file and line range. It adds a source link
  to the block's title bar: `rules.ts · L12–L40 ↗`, to
  `https://github.com/heyitsarpit/flow-state/blob/<sha>/apps/docs/examples/…#L12-L40`. `<sha>` is the commit the
  build runs on (`git rev-parse HEAD` at build); a dirty tree in dev links the branch name instead.
- **Per page.** The "Full runnable example" box becomes one line: the proof file and the test that runs it, both on
  GitHub.
- **Fixture apps.** `packages/flow-state-v3/fixtures/` holds whole apps (`chat`, `kanban`, `shop`, `sign-in`,
  `search`, `command-palette`, `draft`, `player`, `session`, `sync`). A page's "See also" names the ones that use its
  feature; a new Examples page lists them all, one line each, linked to GitHub.
- **Real imports.** A Before example imports the real library: `@tanstack/react-query` becomes a docs
  devDependency, and the stub `examples/cards/parts/react-query.ts` is deleted, since readers following a link see
  the import.

## 4. Worked example: `/machines/rules`

Today the page opens on `lastCents` from a machine it never shows, starts its first block at `})).rules(`, sends the
reader to `/bank`, switches to `Guide/PinLock` halfway, uses `Story.app`, `runtimeSetup`, `actorRef` and `RuleToken`
without defining them, and ends on "Next: …".

As an article:

- **Abstract.** Tests check the cases someone thought of; a rule is a law the machine must keep after every turn of
  every Story and every generated run.
- **1 The problem.** A PIN lock that locks without counting the failure: a test that checks only the state passes.
- **2 The idea.** _Invariant_ (holds after every turn), _turn rule_ (relates before and after one event), _terminal_
  (a state nothing leaves). One definition each.
- **3 Worked example.** `PinLock`'s definition and machine, complete, with `.rules(...)` holding one invariant and
  one turn rule; then the Story that runs it, with `Story.app`, `ensure`, `send` and `checkpoint` glossed in one line
  each.
- **4 Variations.** Scope an invariant to a state (`in: S.LOCKED`); declare `terminals`; share one rule set across
  machines with `rules(PinLock, …)`; prove a rule bites with `expectBroken` against the forgetful machine.
- **5 Limits.** `.rules` once per machine; invariants see only their own actor; `TerminalLeft` when a terminal gets a
  handler.
- **6 Summary.** Four sentences.
- **See also.** `RuleToken`, `Rule`, `verdictOf` in the Reference; the Testing article; the fixture apps whose
  machines carry rules; the Bank case study's `DoneAddsTheDeposit`.

The `lockAfter` factory goes: two machines written out are clearer than one clever function.

## 5. Rollout

1. One lead builds sections 3's link machinery and rewrites `/machines/rules` as the worked example; the user reads
   it live.
2. Then the remaining guide pages, a few per round, each reviewed against section 2, inside Wave 3.

## 6. Review of the first build (2026-12-05)

Uncommitted: the Rules article, the source links and the two-figure Fragments page; four sidecars and a live check
found the items below. Next session fixes them with the user, one-on-one with Opus, then commits.

- **Fragments:** rebuild as the three-panel figure (@proposal.docs-academic-figures decision 5); the compiled view
  moves to Variations and gains the missing `Locked` exit; drop the dead `.pele-flowchart` selector in `_root.css`;
  test the per-page figure counter, not `renderFigure` alone; figure cites in prose are hand-typed numbers.
- **Break-out:** under a 690px column a figure can overrun by 35px a side; check at mid widths.
- **Links:** a dirty production build links the branch, not the SHA; a failed git call falls back to `main`
  silently; path and ref are not URL-encoded; `sourceRef` is untested and caches in a module `let`.
- **Rules article:** one 3-try lock, written forgetful then correct, replaces the four PinLock machines; one rules
  set, not an inline copy that disagrees with `pinLockRules`; prose calls `ForgetfulPinLock` "the strict lock";
  gloss Story, turn, `S`/`E`, `off` at first use; the `TerminalLeft` example needs an `Unlock` event whose handler
  targets `ACTIVE`; confirm "a second `.rules` fails type checking"; section 1's failing test in code.
- **Code:** merge the two remark tree walks and figure builders; derive `files` from `sources`; drop non-doc
  comments.
