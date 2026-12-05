import { Duration, Effect, Formatter, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { definition, Flow, machine } from "../index.ts";
import { Story } from "./testing/index.ts";
import { cliRedactedCut, cliRedactedOf, redactedCut, redactedOf } from "./trace-redact.ts";
import { makeRedactor } from "./redact.ts";

describe("trace-redact copied trace cuts and schedule keys", () => {
  it("redacts sensitive memory, props, and schedules[].key on copied traces", async () => {
    const CutTarget = definition({
      id: "HostRedact/CutTarget",
      states: ["READY"],
      events: { Tick: {} },
      props: {
        apiKey: Schema.String.annotate({ sensitive: true }).pipe(
          Schema.withDecodingDefaultKey(Effect.succeed("prop-secret-77")),
        ),
      },
      memory: {
        holder: Flow.initial(Schema.String.annotate({ sensitive: true }), "READY"),
      },
      schedules: {
        poll: { key: { secretKey: Schema.String.annotate({ sensitive: true }) } },
      },
    });

    const CutTargetMachine = machine(CutTarget, ({ S, E }) => ({
      default: S.READY,
      states: {
        READY: {
          schedules: {
            poll: {
              keys: () => [{ secretKey: "READY" }],
              schedule: Duration.seconds(10),
              send: E.Tick,
            },
          },
        },
      },
    }));

    const run = await Story.machine(CutTargetMachine, {
      id: "host-redact/cut",
      runRules: [],
    })
      .checkpoint("armed")
      .run();

    const cut = run.checkpoints.armed.inspection;

    const fullText = Formatter.formatJson(redactedCut(redactedOf(run.trace), cut));
    const cliText = Formatter.formatJson(cliRedactedCut(cliRedactedOf(run.trace), cut));

    expect(/"holder":"hmac:[0-9a-f]{64}"/u.test(fullText)).toBe(true);
    expect(/"apiKey":"hmac:[0-9a-f]{64}"/u.test(fullText)).toBe(true);
    expect(/"secretKey":"hmac:[0-9a-f]{64}"/u.test(fullText)).toBe(true);

    expect(/"holder":"#[0-9a-f]{4}"/u.test(cliText)).toBe(true);
    expect(/"apiKey":"#[0-9a-f]{4}"/u.test(cliText)).toBe(true);
    expect(/"secretKey":"#[0-9a-f]{4}"/u.test(cliText)).toBe(true);
  });

  it("never weakens a sensitive number bound when learnAll observes the same digits as a word", () => {
    const redactor = makeRedactor(new Uint8Array(32).fill(7));
    const numDigest = redactor.digest(4242);

    redactor.at(Schema.Number.annotate({ sensitive: true }).ast, 4242);
    redactor.learnAll({ code: "4242" }, new Set());

    expect(redactor.text("user4242")).toBe(`user${numDigest}`);
    expect(redactor.text("code 4242")).toBe(`code ${numDigest}`);
  });
});
