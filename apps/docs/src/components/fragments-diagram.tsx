type BoxProps = {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h?: number;
  readonly label: string;
  readonly accent?: boolean;
};

function StateBox({ x, y, w, h = 34, label, accent = false }: BoxProps) {
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={6}
        fill={accent ? "var(--fs-mark-wash)" : "var(--fs-paper-deep)"}
        stroke={accent ? "var(--fs-mark)" : "var(--fs-ink-muted)"}
        strokeWidth={accent ? 1.75 : 1.25}
      />
      <text
        x={x + w / 2}
        y={y + h / 2 + 4}
        textAnchor="middle"
        fill={accent ? "var(--fs-mark)" : "var(--fs-ink)"}
        fontFamily="var(--fs-mono)"
        fontSize={11.5}
        fontWeight={accent ? 600 : 400}
      >
        {label}
      </text>
    </g>
  );
}

type TraitCardProps = {
  readonly x: number;
  readonly title: string;
  readonly detail: string;
};

function TraitCard({ x, title, detail }: TraitCardProps) {
  return (
    <g>
      <rect
        x={x}
        y={68}
        width={348}
        height={58}
        rx={8}
        fill="var(--fs-mark-wash)"
        stroke="var(--fs-mark)"
        strokeWidth={1.25}
        strokeDasharray="5 3"
      />
      <text
        x={x + 14}
        y={89}
        fill="var(--fs-mark)"
        fontFamily="var(--fs-mono)"
        fontSize={12}
        fontWeight={600}
      >
        {title}
      </text>
      <text
        x={x + 14}
        y={109}
        fill="var(--fs-ink-soft)"
        fontFamily="var(--fs-sans)"
        fontSize={11.5}
      >
        {detail}
      </text>
      <line
        x1={x + 174}
        y1={126}
        x2={x + 174}
        y2={152}
        stroke="var(--fs-mark)"
        strokeWidth={1.25}
        strokeDasharray="3 3"
        markerEnd="url(#fs-arrow-mark)"
      />
    </g>
  );
}

type ArrowProps = {
  readonly x1: number;
  readonly x2: number;
  readonly y: number;
  readonly label?: string;
  readonly accent?: boolean;
};

function Arrow({ x1, x2, y, label, accent = false }: ArrowProps) {
  const color = accent ? "var(--fs-mark)" : "var(--fs-ink-muted)";

  return (
    <g>
      <line
        x1={x1}
        y1={y}
        x2={x2}
        y2={y}
        stroke={color}
        strokeWidth={accent ? 1.5 : 1.3}
        markerEnd={accent ? "url(#fs-arrow-mark)" : "url(#fs-arrow-muted)"}
      />
      {label !== undefined && (
        <text
          x={(x1 + x2) / 2}
          y={y - 7}
          textAnchor="middle"
          fill={color}
          fontFamily="var(--fs-mono)"
          fontSize={10}
        >
          {label}
        </text>
      )}
    </g>
  );
}

export function FragmentsDiagram() {
  return (
    <figure style={{ margin: "1.75rem 0" }}>
      <svg
        viewBox="0 0 760 420"
        role="img"
        aria-label="Traits attach alongside host states without adding states, while a 4-state subroutine encapsulates one host state and leaves via typed exits"
        style={{ width: "100%", height: "auto", display: "block" }}
      >
        <defs>
          <marker
            id="fs-arrow-muted"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--fs-ink-muted)" />
          </marker>
          <marker
            id="fs-arrow-mark"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--fs-mark)" />
          </marker>
        </defs>

        <rect
          x={8}
          y={8}
          width={744}
          height={404}
          rx={12}
          fill="var(--fs-paper-deep)"
          stroke="var(--fs-ink-faint)"
          strokeWidth={1.25}
        />
        <text
          x={24}
          y={34}
          fill="var(--fs-ink)"
          fontFamily="var(--fs-mono)"
          fontSize={13}
          fontWeight={600}
        >
          ProtectedDeposit (compiled into one graph)
        </text>

        <text
          x={24}
          y={58}
          fill="var(--fs-ink-muted)"
          fontFamily="var(--fs-sans)"
          fontSize={12}
          fontWeight={600}
        >
          1. Traits — attach alongside your states (add memory, timers &amp; guards; zero new host
          states)
        </text>
        <TraitCard
          x={24}
          title="trait: Debounce"
          detail="Input → 300ms timer → commits settled value"
        />
        <TraitCard
          x={388}
          title="trait: RetryCooldown"
          detail="Failed → 5s timer → denies Retry until cooled"
        />

        <rect
          x={24}
          y={156}
          width={712}
          height={72}
          rx={8}
          fill="var(--fs-paper)"
          stroke="var(--fs-ink-faint)"
          strokeWidth={1.2}
        />
        <text
          x={38}
          y={175}
          fill="var(--fs-ink-muted)"
          fontFamily="var(--fs-sans)"
          fontSize={11.5}
          fontWeight={600}
        >
          2. Host machine lifecycle
        </text>
        <StateBox x={44} y={185} w={110} label="READY" />
        <Arrow x1={154} x2={226} y={202} label="Request" />
        <StateBox x={230} y={184} w={170} h={36} label="VERIFYING" accent />
        <Arrow x1={400} x2={482} y={202} label="Verified" accent />
        <StateBox x={486} y={185} w={104} label="SENDING" />
        <Arrow x1={590} x2={624} y={202} />
        <StateBox x={628} y={185} w={90} label="DONE" />

        <line
          x1={315}
          y1={220}
          x2={315}
          y2={246}
          stroke="var(--fs-mark)"
          strokeWidth={1.5}
          markerEnd="url(#fs-arrow-mark)"
        />

        <rect
          x={24}
          y={250}
          width={712}
          height={146}
          rx={8}
          fill="var(--fs-paper)"
          stroke="var(--fs-mark)"
          strokeWidth={1.5}
        />
        <text
          x={38}
          y={272}
          fill="var(--fs-mark)"
          fontFamily="var(--fs-mono)"
          fontSize={12}
          fontWeight={600}
        >
          3. Subroutine inside VERIFYING → VerifyCode (4 encapsulated states)
        </text>
        <StateBox x={44} y={292} w={104} h={36} label="SENDING" />
        <Arrow x1={148} x2={202} y={310} label="Sent" />
        <StateBox x={206} y={292} w={112} h={36} label="AWAITING" />
        <Arrow x1={318} x2={380} y={310} label="Submit" />
        <StateBox x={384} y={292} w={112} h={36} label="CHECKING" />
        <Arrow x1={496} x2={580} y={310} label="tries ≥ 4" />
        <StateBox x={584} y={292} w={112} h={36} label="LOCKED" />

        <path
          d="M 426 328 L 426 348 L 262 348 L 262 332"
          fill="none"
          stroke="var(--fs-ink-muted)"
          strokeWidth={1.2}
          markerEnd="url(#fs-arrow-muted)"
        />
        <text
          x={344}
          y={362}
          textAnchor="middle"
          fill="var(--fs-ink-muted)"
          fontFamily="var(--fs-mono)"
          fontSize={10}
        >
          Wrong (tries &lt; 4)
        </text>

        <rect x={44} y={370} width={652} height={20} rx={4} fill="var(--fs-mark-wash)" />
        <text
          x={370}
          y={384}
          textAnchor="middle"
          fill="var(--fs-mark)"
          fontFamily="var(--fs-mono)"
          fontSize={10.5}
          fontWeight={600}
        >
          Typed exits: Valid → exits.Verified (host → SENDING) · Cancel / Locked → host returns to
          READY
        </text>
      </svg>
    </figure>
  );
}
