---
proposal docs-academic-figures
status accepted user 2026-12-05
    proposed agent reviewer 2026-12-05
description Proposes a textbook look for every docs figure and card: Harel statecharts drawn by Pele, ink line art, numbered captions; Fragments is the worked example.
---
# Docs figures in a textbook style (2026-12-05)

**Bottom line:** draw every machine as a Harel statechart (the notation UML state machines standardise) with Pele's
`stateDiagram-v2`, set every figure as ink line art on the page with a numbered caption, and restyle the cards as
interactive figures in the same ink. Fragments is the worked example (section 3); a Pele spike already renders it.
The user chose A on all four questions in section 6. It changes the look in
@proposal.docs-illustrations sections 2 and 4, not the behaviour.

## 1. The look

- **A1 Ink, not boxes.** A figure sits on the page: no background panel, no shaded fills. Thin ink strokes
  (`--fs-ink`), states filled with the page colour. Emphasis is a heavier stroke, not a colour.
- **A2 Type.** Labels in the serif (`--fs-serif`). State names in small caps; edge labels (events) in italic.
  Code identifiers in flowcharts (`ensureActor`, `useView`) stay in mono, because they are code.
- **A3 Numbered caption below.** `Figure 2.` in small caps, then one sentence. The caption replaces the legend line;
  prose cites figures by number ("Figure 2 shows…"). Numbers count per page.
- **A4 One accent at most.** Static figures are monochrome. Cards may use `--fs-err` for `✗` and `--fs-ok` for `✓`
  only; everything else is ink.
- **A5 Width.** The text column is 690px; a figure may break out to 760px, as wide figures do in a printed page.
  Edge labels stay `≥ 13px`.

## 2. Notation for machines

| Flow concept              | Drawn as                                                                  |
| ------------------------- | ------------------------------------------------------------------------- |
| State                     | Rounded rectangle, name in small caps                                     |
| Default child (`default`) | Filled dot with an arrow to it (`[*] --> X`)                              |
| Compound state            | Rounded box with a name compartment, its children inside                  |
| Transition                | Arrow labelled `Event [guard]` in italic                                  |
| Staying put on an event   | Self-loop                                                                 |
| Subroutine, as written    | One state `VERIFYING : VerifyCode`; arrows leave it labelled `⊗ ExitName` |
| Trait                     | UML note on its state: `trait amount = Debounce`                          |
| Final state (if any)      | Bullseye (`--> [*]`); the Bank has none, since `DONE` auto-resets         |

`⊗` is UML's exit-point mark; Mermaid cannot draw exit points on a border, so the glyph on the label stands in.

## 3. Worked example: Fragments

Both figures render with Pele 1.13 today; the spike drew them at 605×365 and 706×394 at 14px.

````md
```mermaid
stateDiagram-v2
  accTitle: Deposit as written
  accDescr: OPEN holds EDITING and REVIEW and carries the Debounce trait; Verify enters the VerifyCode subroutine, which leaves through Verified to REVIEW, or Cancelled or Locked to EDITING.
  direction LR
  [*] --> OPEN
  state OPEN {
    [*] --> EDITING
    EDITING --> REVIEW : Review
  }
  note left of OPEN : trait amount = Debounce
  state "VERIFYING : VerifyCode" as VERIFYING
  OPEN --> VERIFYING : Verify
  VERIFYING --> REVIEW : ⊗ Verified
  VERIFYING --> EDITING : ⊗ Cancelled
  VERIFYING --> EDITING : ⊗ Locked
```
````

**Figure 1.** _Deposit as written._ The trait and the subroutine each stay one named piece.

````md
```mermaid
stateDiagram-v2
  accTitle: Deposit compiled
  accDescr: One flat graph. Verify from anywhere in OPEN enters SENDING_CODE; Sent leads to AWAITING; Submit with the right code goes to REVIEW, a wrong one stays, the fifth miss locks; Cancel from anywhere in VERIFYING returns to EDITING.
  direction LR
  [*] --> OPEN
  state OPEN {
    [*] --> EDITING
    EDITING --> REVIEW : Review
  }
  OPEN --> VERIFYING : Verify
  state VERIFYING {
    [*] --> SENDING_CODE
    SENDING_CODE --> AWAITING : Sent
    AWAITING --> AWAITING : Submit [wrong]
    AWAITING --> LOCKED : Submit [5th miss]
  }
  AWAITING --> REVIEW : Submit [right]
  VERIFYING --> EDITING : Cancel
```
````

**Figure 2.** _Deposit compiled._ The exits become plain transitions; the trait becomes part of `OPEN`.

Theme, on the figure wrapper (Pele's own class names, checked in its SVG output):

```css
.fs-figure {
  --pele-bg: transparent;
  --pele-fg: var(--fs-ink);
  --pele-line: var(--fs-ink);
  --pele-border: var(--fs-ink);
  --pele-surface: var(--fs-paper);
  --pele-surface-alt: var(--fs-paper);
  --pele-accent: var(--fs-ink);
  --pele-font: var(--fs-serif);
  --pele-radius: 12px;
}
.fs-figure .pele-state .pele-label { font-variant-caps: all-small-caps; letter-spacing: 0.04em; }
.fs-figure .pele-edge-label { font-style: italic; }
.fs-figure .pele-flowchart .pele-label { font-family: var(--fs-mono); }
```

The measurer becomes a serif one (about 0.52 em per glyph), replacing the mono measurer in `remark-pele.ts`.

## 4. Every other static figure

- Machine figures (Fragments, `/`, the generated Bank state diagrams, States & Events if it gains one) use section 2.
  The generated diagrams come from `flow graph`; their notation changes only if the CLI's Mermaid does, which is a
  package question.
- Flowcharts (App & Runtime, React, Reads, Domains, Privacy, Stories & Fakes, Inspection, Testing, CLI) keep their
  content and take A1–A5: ink, serif captions, mono identifiers, numbered caption.

## 5. Cards as interactive figures

The behaviour (@proposal.docs-illustrations section 2) stays; only the dress changes.

- **Frame:** no card box. A hairline rule above and below, like a booktabs table; the question sits above in serif
  italic; the caption below is `Figure n.` plus the narration line, which already updates per step.
- **Button:** an outlined text button in small caps (`▸ Deposit`, `▸ Replay`), not a filled blue block.
- **Tape as a timing diagram:** hairline lanes; the time axis ticks in serif oldstyle figures (`0 s`, `1 s`); a request
  is a thin arrow from send to answer, not a filled bar; marks are bare glyphs at `≥ 16px`, no boxes; the end state
  is small caps at the row's end (`DONE`, `REFUSED`).
- **Code strip as a listing:** mono with line numbers, titled `Listing n.` in small caps; the active line gets a `▸`
  in the margin and weight, not a fill. No wrapping inside an identifier: a column too narrow stacks instead.

## 6. Decisions

1. **The look.** [decided: user 2026-12-05] A. A: adopt sections 1–2 for static figures. B: adopt only the Harel notation, keep today's panels and
   colours. _Recommend A._
2. **Cards.** [decided: user 2026-12-05] A. You liked the current card styling earlier. A: restyle the cards too (section 5), in the Round B fix
   round, so Round C's seven cards are built once in the new dress. B: keep today's card look; only figures change.
   _Recommend A_, since one visual language across figures and cards is what makes it read as a textbook.
3. **Figure numbers.** [decided: user 2026-12-05] A. A: per page, cited in prose. B: no numbers, caption text only. _Recommend A._
4. **Width.** [decided: user 2026-12-05] A. A: figures may break out to 760px. B: fit 690px by tightening layout. _Recommend A._
5. **Fragments figure.** [decided: user 2026-12-05] A. One Figure 1 in three panels replaces section 3's two figures:
   (a) the host with «trait» and «subroutine» labels and `⊗` exits, (b) the trait as a UML class box, (c) the
   subroutine with every guard and action; the caption carries the key. Spike: `apps/docs/design/fragments-panels-spike.html`.
   Why: the two figures lacked labels and structure. Reverse: restore section 3's two figures.
6. **Compiled view.** [decided: user 2026-12-05] A. A small figure under Variations, captioned "what Flow runs".

## 7. Rollout, if accepted

1. One Sonnet lead builds the Fragments example (section 3) in the site, including the theme and serif measurer.
   You look at it live before anything else changes.
2. The same lead applies A1–A5 to every other static figure.
3. The card kit takes section 5 in the Round B fix round; Round C builds its seven cards in that dress.
