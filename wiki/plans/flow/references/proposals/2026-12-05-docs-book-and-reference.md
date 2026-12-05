---
proposal docs-book
status accepted user 2026-12-05
    proposed agent reviewer 2026-12-05
description Splits the docs into a Book of chapters and a Reference of API and feature entries; the Reference is built first.
---
# Docs as a Book and a Reference (2026-12-05)

**Bottom line:** the site has two halves. The Book teaches in chapters that build on each other, so an idea comes back
deeper when it meets another. The Reference is for lookup: generated API entries plus one short, complete entry per
feature. The Reference is built first, because it is mechanical, easy to judge, and it is what the Book will link to.
This replaces the standalone-article rules of @proposal.docs-articles-and-sources for teaching pages.

## 1. Decisions

- **Two halves** [decided: user 2026-12-05]: a Book and a Reference. Prior art: _The Rust Programming Language_ and
  its Reference.
- **Running examples** [decided: user 2026-12-05]: a few apps, each across several chapters (for example a Bank for
  writes and rules, a search box for reads and streams, a chat app for React).
- **Reading order** [decided: user 2026-12-05]: parts, linear inside; each part names the parts it needs first.
- **Feature entries** [decided: user 2026-12-05]: each feature gets a short, complete Reference entry: what it is, one
  small example, its limits, and links to the chapters that use it.
- **Order of work** [decided: user 2026-12-05]: the Reference first; the Book's outline is settled later, not now.

## 2. A feature entry [decided: user 2026-12-05]

**Usage and Troubleshooting** [decided: user 2026-12-05]: revised the same day to react.dev's shape. Why: recipes and symptoms
are what a reader looking something up lands on. Reverse: restore What it is, Example, Figure, Limits.

```
Title
Summary          one paragraph: what the feature is and the problem it solves
Usage            recipes titled as gerunds ("Showing a value every screen shares"), each a small complete example,
                 included from a checked proof file and linked on GitHub; a figure sits in the recipe it explains
Troubleshooting  first-person symptoms ("My read fires twice for the same account"), each a short diagnosis and fix
API              links to its generated API entries
Used in          fixture apps now; Book chapters once they exist
```

Today's guide pages (Rules, Fragments, Guards, Schedules, Writes, Reads, Streams, …) are cut to this shape. Narrative
that teaches by building moves to the Book later; nothing is deleted until a chapter holds it.

## 3. Order inside the Reference [decided: user 2026-12-05]

1. **API entries:** @proposal.docs-polish-plan Wave 2 as accepted: doc comments on every public option and field in
   `packages/flow-state-v3`, then rebuild `apps/docs/scripts/reference.ts`.
2. **Feature entries:** Rules and Fragments first, cut down from today's pages, Fragments with the three-panel
   figure; their fixes are listed in @proposal.docs-articles-and-sources section 6. Then the rest.
3. **Who builds** [decided: user 2026-12-05]: the user and Opus build the generator and the first feature entry; a
   Sonnet lead then repeats the pattern across the rest, with a review each round.

## 4. Examples: one per feature, none per API entry

A feature entry's example is the proof file its guide page already has (`apps/docs/examples/guides/`, one per page).
An API entry's example is its doc comment's `@example`, linked to its source line on GitHub by the generator. No
example file is written per API entry.

## 5. The API pass

The inventory on 2026-12-05 counted 354 exports (106 values, 248 types); 3 lack a summary, 98 values lack an
`@example`, and 365 of 906 options and fields lack a doc comment.

- **Examples** [decided: user 2026-12-05]: only what app code calls gets an `@example`: the builders, `Flow` and
  `Feed` members, `Story`, `Fake` and the React hooks. Types get none; the entries that use them show them.
- **Testing surface** [decided: user 2026-12-05]: before documenting `flow-state/testing` (162 exports), list which
  exports are for users; trimming the rest is a package change in its own proposal.
- **First slice** [decided: user 2026-12-05]: the operations page (`transaction`, `resource`, `stream`) end to end:
  doc comments on their options, the checker-derived Options list, one example each. The user judges it, then the
  pass repeats page by page.
- **Entry order** [decided: user 2026-12-05]: summary of one to three sentences, When to use, the example, one small
  section per option (its own anchor, prose, a snippet when it helps), Returns, Details, Gotchas, See. This overrides
  the order in @page.docs-micro-rubric R1.
- **"When to use" and "Details", written well** [decided: user 2026-12-05]: as in Effect's reference. When to use
  names the situation and the alternative (`stream` when the server pushes, `transaction` when the call changes
  something); never a file name, since names like `*.contracts.ts` are a convention, not a requirement. Details says
  how the thing behaves. The 112 existing sections are rewritten as each page is done.
- **When an entry has Returns** [decided: user 2026-12-05]: only when the caller uses the result where it called
  (reads fields, calls methods, renders it), the result is not obvious from the summary, and it can be said without
  another module's API, in one or two sentences, linking the value's own entry if it has one. Never for
  declarations consumed elsewhere (contracts, `definition`, `machine`, `trait`, `subroutine`, `rules`), `void`, or an
  Effect whose success Details covers. Written as an `@returns` tag; the generator shows no Returns without one.

## 6. CLI entries [decided: user 2026-12-05]

The Reference gets one entry per `flow` command (`check`, `explain`, `graph`, `story`, `trace`), generated from the
CLI's own definitions: every command, argument and flag already carries `withDescription` in
`packages/flow-state-v3/src/host/cli/`. An entry shows the usage line, the arguments and flags with their
descriptions and defaults, one example run with its output, and the exit codes. The finding and error codes stay in
the errors page. Generated, so it cannot drift from the binary.

## 7. Carried over

The source-link decisions of @proposal.docs-articles-and-sources (sections 1 and 3: build-time permalinks, a GitHub
link per block, fixture apps in "Used in") hold for both halves, and its section 6 is the fix list for the Rules and
Fragments entries. Its article template is replaced by section 2 here for the Reference and by chapters for the Book.
