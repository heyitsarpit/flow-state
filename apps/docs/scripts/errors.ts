// The error-code catalog page: every code in the package's CATALOG with its class, whether a boot
// report names it, and its closed reasons. An `InvalidConfiguration` reason also carries its
// severity, what it finds and how to comply, read from the package's message table.
import { CATALOG, type Code, MESSAGES } from "../../../packages/flow-state-v3/src/error.ts";
import { reasonRows } from "../../../packages/flow-state-v3/src/host/cli/explain-text.ts";

const reasonLines = (code: Code) =>
  reasonRows(code).map(({ reason, severity }) => {
    if (code !== "InvalidConfiguration") return `- \`${reason}\``;

    const message = MESSAGES.InvalidConfiguration(["<id>"], { reason: reason as never });

    return `- \`${reason}\` (${severity}): ${message.summary}. ${message.help}`;
  });

export const errorsPage = (): string => {
  const codes = Object.keys(CATALOG).sort() as Array<Code>;
  const sections = codes.map((code) => {
    const row = CATALOG[code];
    const reasons = reasonLines(code);

    return [
      `## ${code}`,
      "",
      `Class: ${row.class}. ${row.report ? "A boot report names it." : "Raised as a Diagnostic."}`,
      "",
      ...(reasons.length === 0 ? ["No closed reasons."] : ["Reasons:", "", ...reasons]),
      "",
    ].join("\n");
  });

  return (
    [
      "# Error codes",
      "",
      `Every code Flow raises or reports: ${codes.length} in all.`,
      "",
      ...sections,
    ]
      .join("\n")
      .trimEnd() + "\n"
  );
};
