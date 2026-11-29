import { Effect, Layer, Result } from "effect";
import * as React from "react";
import { describe, expect, it } from "vite-plus/test";
import { PagerMachine } from "../../../fixtures/search/machines/pager.ts";
import { globex } from "../../../fixtures/session/app.ts";
import { Org, OrgMachine } from "../../../fixtures/session/machines/org.ts";
import { CATALOG, Store } from "../../../src/host/internals.ts";
import { Fake } from "../../../src/host/testing/index.ts";
import { type Actor, app, runtimeSetup } from "../../../src/index.ts";
import { useActorByRef, useView } from "../../../src/react/index.ts";
import { renderInDom } from "../../react/dom.ts";
import { the } from "./events.ts";
import { codeOf, provided } from "./harness.ts";

// Reads a hook makes without ensuring (Host R15, I24; React O2) and the props code (Diagnostics
// code list): `InvalidProps` is a `SchemaValidation` reason.

const OrgName = ({ org }: { readonly org: Actor<typeof Org> }) =>
  React.createElement("span", {
    "data-org": useView(org, (s) => s.memory.name),
    "data-lifecycle": useView(org, (s) => s.lifecycle),
  });

const OtherOrg = () => {
  const org = useActorByRef(globex);

  return org === null
    ? React.createElement("span", { "data-org": "none" })
    : React.createElement(OrgName, { org });
};

describe("a lookup of an identity with a record is never none (Host R15, I24; React O2)", () => {
  it("Host R15; React O2: globex, renamed and saved in an earlier session and not held in this one, looks up to its record's name", async () => {
    const store = Fake.storage.layer();

    const setup = () =>
      runtimeSetup({
        app: app({ id: "workspace", machines: { org: OrgMachine } }),
        scope: "workspace",
        persistence: { captureMs: 0 },
        services: store,
      });

    const before = setup().construct();
    await Effect.runPromise(before.ready());
    before.ensureActor(globex).send(Org.E.Rename({ name: "Globex Corp" }));
    await Effect.runPromise(before.dispose());

    const after = setup().construct();
    await Effect.runPromise(after.ready());
    const view = await renderInDom(provided(after, React.createElement(OtherOrg)));

    try {
      expect(view.container.querySelector("[data-org]")?.getAttribute("data-org")).toBe(
        "Globex Corp",
      );
    } finally {
      await view.unmount();
      await Effect.runPromise(after.dispose());
    }
  });
});

describe("a lookup of an ended or quarantined identity is never none (Host R15, I24)", () => {
  it("Host R15, I24: globex, renamed then disposed in this session, looks up to its last name, disposed", async () => {
    const runtime = runtimeSetup({
      app: app({ id: "workspace", machines: { org: OrgMachine } }),
    }).construct();

    await Effect.runPromise(runtime.ready());
    runtime.ensureActor(globex).send(Org.E.Rename({ name: "Globex Corp" }));
    runtime.disposeActor(globex);
    const view = await renderInDom(provided(runtime, React.createElement(OtherOrg)));

    try {
      const shown = the(view.container, "[data-org]");

      expect([shown.getAttribute("data-org"), shown.getAttribute("data-lifecycle")]).toEqual([
        "Globex Corp",
        "disposed",
      ]);
    } finally {
      await view.unmount();
    }
  });

  it("Host R15, I24: globex, whose saved record is unreadable at boot, looks up as quarantined", async () => {
    const unreadable = Layer.succeed(
      Store,
      Store.of({
        load: Effect.succeed(new Map([["actor/Workspace/Org/globex", "{not valid json"]])),
        write: () => Effect.void,
        clear: Effect.void,
      }),
    );

    const runtime = runtimeSetup({
      app: app({ id: "workspace", machines: { org: OrgMachine } }),
      scope: "workspace",
      persistence: { captureMs: 0 },
      services: unreadable,
    }).construct();

    await Effect.runPromise(runtime.ready());
    const view = await renderInDom(provided(runtime, React.createElement(OtherOrg)));

    try {
      expect(the(view.container, "[data-org]").getAttribute("data-lifecycle")).toBe("quarantined");
    } finally {
      await view.unmount();
    }
  });
});

describe("InvalidProps is a SchemaValidation reason (Diagnostics; Changes R20)", () => {
  it("Diagnostics: the code list names InvalidProps under SchemaValidation, and a pager patch its Schema refuses throws it", async () => {
    const runtime = runtimeSetup({
      app: app({ id: "search", machines: { pager: PagerMachine } }),
    }).construct();

    await Effect.runPromise(runtime.ready());
    const pager = runtime.createActor(PagerMachine, { input: {}, props: {} });
    const refused = Result.try({ try: () => pager.setProps({ size: 0 }), catch: codeOf });

    expect(refused).toEqual(Result.fail({ code: "SchemaValidation", reasons: ["InvalidProps"] }));
    expect(CATALOG.SchemaValidation.reasons).toContain("InvalidProps");
  });
});
