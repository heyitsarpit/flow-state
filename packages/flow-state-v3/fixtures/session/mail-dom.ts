/* oxlint-disable flow-state/no-host-apis -- the raw DOM form of the screen is DOM code by definition */
import { Option } from "effect";
import { mainInbox } from "./app.ts";
import { mailSearch, rowMenu } from "./mail-app.ts";
import { MailSearch } from "./machines/mail-search.ts";
import { RowMenu } from "./machines/row-menu.ts";
import { connect, handle, type Runtime, type Surface, surfaceOf } from "../../src/index.ts";

// The same mail screen with raw DOM and the root route's bridge (Presentation O5): no library, so
// the row menu's toggle and Escape are the screen's own code, reported through `handle.callback`.

/**
 * The search form's query field as text.
 */
export const queryOf = (form: HTMLFormElement) => {
  const q = new FormData(form).get("q");

  return q instanceof File ? "" : (q ?? "");
};

type Row = { readonly li: HTMLLIElement; readonly disconnect: () => void };

/**
 * Mounts the mail screen under `root`, reading actors from `surface`; returns the unmount.
 */
export const mountMail = (root: HTMLElement, surface: Surface) => {
  const search = surface.ensure(mailSearch);
  const menu = surface.ensure(rowMenu);
  const inbox = surface.ensure(mainInbox);
  const markup = document.createElement("template");
  markup.innerHTML = `<form><input name="q" aria-label="search mail"><button type="submit">Search</button></form>
    <ul></ul><div role="menu" hidden><button role="menuitem">Archive</button></div>`;
  root.replaceChildren(markup.content);
  const form = root.querySelector("form");
  const input = root.querySelector("input");
  const list = root.querySelector("ul");
  const panel = root.querySelector<HTMLElement>("[role=menu]");
  const archive = panel?.querySelector("button");

  if (form === null || input === null || list === null || panel === null || !archive) {
    throw new Error("the mail screen's markup is missing a part");
  }

  const rows = new Map<string, Row>();

  const change = handle.callback(
    menu.actor,
    (open: boolean, details: { readonly reason: string; readonly event: Event }, itemId: string) =>
      open ? RowMenu.E.Open({ itemId }) : RowMenu.E.Close({ itemId, reason: details.reason }),
    { sends: [RowMenu.E.Open, RowMenu.E.Close], name: "menuChange" },
  );

  const openRow = () =>
    Option.match(menu.actor.getSnapshot(), {
      onNone: () => null,
      onSome: (s) => (s.state === "OPEN" ? s.memory.openFor : null),
    });

  const onKey = (e: KeyboardEvent) => {
    const at = openRow();

    if (at !== null && e.key === "Escape") change(false, { reason: "escape-key", event: e }, at);
  };

  const fixed = connect.all(
    connect(
      form,
      handle(
        search.actor,
        {
          submit: MailSearch.E.Submitted.from((e) => ({
            query: queryOf(e.currentTarget),
          })),
        },
        { submit: (e) => e.preventDefault() },
      ),
    ),
    connect(
      input,
      handle(search.actor, {
        input: MailSearch.E.QueryChanged.from((e) => ({ query: e.currentTarget.value })),
      }),
    ),
    connect(archive, handle(menu.actor, { click: RowMenu.E.Archive() })),
  );

  document.addEventListener("keydown", onKey);

  const render = () => {
    const s = Option.getOrNull(search.actor.getSnapshot());
    const m = Option.getOrNull(menu.actor.getSnapshot());
    const box = Option.getOrNull(inbox.actor.getSnapshot());

    if (s === null || m === null || box === null) return;

    if (input.value !== s.memory.query) input.value = s.memory.query;
    const shown = box.memory.messages.filter((msg) => !m.memory.archived.includes(msg.id));

    for (const [id, row] of rows) {
      if (!shown.some((msg) => msg.id === id)) {
        row.disconnect();
        row.li.remove();
        rows.delete(id);
      }
    }

    for (const msg of shown) {
      if (rows.has(msg.id)) continue;
      const li = document.createElement("li");
      const button = document.createElement("button");
      li.dataset["row"] = msg.id;
      button.textContent = "⋯";
      button.setAttribute("aria-label", `Actions for ${msg.from}`);
      li.append(msg.from, button);
      list.append(li);

      const toggle = (e: MouseEvent) =>
        change(openRow() !== msg.id, { reason: "trigger-press", event: e }, msg.id);

      button.addEventListener("click", toggle);

      const declared = connect(
        button,
        handle.declare(menu.actor, RowMenu.E.Open({ itemId: msg.id })),
      );

      rows.set(msg.id, {
        li,
        disconnect: () => {
          declared();
          button.removeEventListener("click", toggle);
        },
      });
    }

    panel.hidden = m.state !== "OPEN";
  };

  render();
  const unsubscribe = [menu.actor.subscribe(render), search.actor.subscribe(render)];

  return () => {
    for (const u of unsubscribe) u();
    document.removeEventListener("keydown", onKey);

    for (const row of rows.values()) row.disconnect();
    fixed();
    search.release();
    menu.release();
    inbox.release();
    root.replaceChildren();
  };
};

/**
 * The raw DOM mail screen as its page boots it: mounted under the live Runtime's Surface.
 */
export const startMail = (root: HTMLElement, runtime: Runtime) =>
  mountMail(root, surfaceOf(runtime));
