// @effect-diagnostics unstableApiUsage:off -- the CLI is built on effect/cli, which Effect marks unstable.
import { Flag } from "effect/cli";
import { flowError } from "../../error.ts";

// The flags several commands share, and the refusal of a command's arguments.

/**
 * A refusal of a command's arguments, naming what was wrong.
 */
export const invalidArgs = (name: string) =>
  flowError([{ code: "InvalidUsage", path: ["cli"], details: { reason: "Arguments", name } }]);

export const projectRoot = Flag.String("project-root").pipe(
  Flag.withDescription('The folder that holds flow.config.ts (default: ".")'),
  Flag.withDefault("."),
);

export const formatFlag = Flag.Literals("format", ["text", "json"]).pipe(
  Flag.withDescription('Output format: text or json (default: "text")'),
  Flag.withMetavar("text|json"),
  Flag.withDefault("text"),
);

export const appFlag = Flag.optional(Flag.String("app")).pipe(
  Flag.withDescription("Filter to one app id from flow.config.ts"),
);

export const cleanFlag = Flag.Boolean("all").pipe(
  Flag.withDescription("Include clean apps"),
  Flag.withDefault(false),
);

export const allFlag = Flag.Boolean("all").pipe(
  Flag.withDescription("Include internal/routine plumbing events"),
  Flag.withDefault(false),
);

export const fullFlag = Flag.Boolean("full").pipe(
  Flag.withDescription("Include full sanitized memory on every published event"),
  Flag.withDefault(false),
);

export const issuesFlag = Flag.Boolean("issues").pipe(
  Flag.withDescription("Show only issue, denial, dropped, refused or failed events"),
  Flag.withDefault(false),
);

export const stepFlag = Flag.optional(Flag.String("step")).pipe(
  Flag.withDescription("Filter trace to one step (<n>) or closed range (<from>..<to>)"),
);

export const actorFlag = Flag.optional(Flag.String("actor")).pipe(
  Flag.withDescription("Filter trace to events matching an actor substring"),
);

export const limitFlag = Flag.Int("limit").pipe(
  Flag.withDescription("Maximum trace body lines in text mode, 0 for unlimited (default: 200)"),
  Flag.withDefault(200),
);
