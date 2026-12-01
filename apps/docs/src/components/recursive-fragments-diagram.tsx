export function RecursiveFragmentsDiagram() {
  return (
    <figure style={{ margin: "1.25rem 0 1.75rem" }}>
      <svg
        viewBox="0 0 760 220"
        role="img"
        aria-label="Recursive composition: a machine can embed traits that embed nested traits, and subroutines that embed both traits and nested subroutines to arbitrary depth"
        style={{ width: "100%", height: "auto", display: "block" }}
      >
        {/* Outer Machine */}
        <rect
          x={8}
          y={8}
          width={744}
          height={204}
          rx={12}
          fill="var(--fs-paper-deep)"
          stroke="var(--fs-ink-faint)"
          strokeWidth={1.25}
        />
        <text
          x={24}
          y={32}
          fill="var(--fs-ink)"
          fontFamily="var(--fs-mono)"
          fontSize={12.5}
          fontWeight={600}
        >
          Host Machine
        </text>

        {/* Left: Trait embedding a nested Trait */}
        <rect
          x={24}
          y={46}
          width={320}
          height={148}
          rx={8}
          fill="var(--fs-mark-wash)"
          stroke="var(--fs-mark)"
          strokeWidth={1.25}
          strokeDasharray="5 3"
        />
        <text
          x={38}
          y={68}
          fill="var(--fs-mark)"
          fontFamily="var(--fs-mono)"
          fontSize={12}
          fontWeight={600}
        >
          Trait A
        </text>
        <text x={38} y={86} fill="var(--fs-ink-soft)" fontFamily="var(--fs-sans)" fontSize={11}>
          Adds memory, schedules &amp; guards
        </text>

        <rect
          x={42}
          y={102}
          width={284}
          height={76}
          rx={7}
          fill="var(--fs-paper)"
          stroke="var(--fs-mark)"
          strokeWidth={1.25}
          strokeDasharray="4 3"
        />
        <text
          x={56}
          y={124}
          fill="var(--fs-mark)"
          fontFamily="var(--fs-mono)"
          fontSize={11.5}
          fontWeight={600}
        >
          Nested Trait B
        </text>
        <text x={56} y={144} fill="var(--fs-ink-soft)" fontFamily="var(--fs-sans)" fontSize={11}>
          Traits can embed other traits…
        </text>
        <text x={56} y={162} fill="var(--fs-ink-muted)" fontFamily="var(--fs-mono)" fontSize={10.5}>
          (compiles flat into the host graph)
        </text>

        {/* Right: Subroutine embedding both a Trait and a nested Subroutine */}
        <rect
          x={364}
          y={46}
          width={372}
          height={148}
          rx={8}
          fill="var(--fs-paper)"
          stroke="var(--fs-mark)"
          strokeWidth={1.5}
        />
        <text
          x={378}
          y={68}
          fill="var(--fs-mark)"
          fontFamily="var(--fs-mono)"
          fontSize={12}
          fontWeight={600}
        >
          Subroutine A (mounted as a host state)
        </text>

        {/* Embedded Trait inside Subroutine */}
        <rect
          x={380}
          y={82}
          width={156}
          height={96}
          rx={6}
          fill="var(--fs-mark-wash)"
          stroke="var(--fs-mark)"
          strokeWidth={1.2}
          strokeDasharray="4 3"
        />
        <text
          x={392}
          y={104}
          fill="var(--fs-mark)"
          fontFamily="var(--fs-mono)"
          fontSize={11}
          fontWeight={600}
        >
          Embedded Trait
        </text>
        <text x={392} y={124} fill="var(--fs-ink-soft)" fontFamily="var(--fs-sans)" fontSize={11}>
          Own timers &amp; guards
        </text>
        <text x={392} y={142} fill="var(--fs-ink-soft)" fontFamily="var(--fs-sans)" fontSize={11}>
          scoped to this flow
        </text>

        {/* Nested Subroutine inside Subroutine */}
        <rect
          x={548}
          y={82}
          width={172}
          height={96}
          rx={6}
          fill="var(--fs-paper-deep)"
          stroke="var(--fs-mark)"
          strokeWidth={1.3}
        />
        <text
          x={560}
          y={104}
          fill="var(--fs-mark)"
          fontFamily="var(--fs-mono)"
          fontSize={11}
          fontWeight={600}
        >
          Nested Subroutine B
        </text>
        <text x={560} y={124} fill="var(--fs-ink-soft)" fontFamily="var(--fs-sans)" fontSize={11}>
          Own states &amp; typed exits
        </text>
        <text x={560} y={142} fill="var(--fs-ink-soft)" fontFamily="var(--fs-sans)" fontSize={11}>
          (can nest deeper too…)
        </text>
      </svg>
    </figure>
  );
}
