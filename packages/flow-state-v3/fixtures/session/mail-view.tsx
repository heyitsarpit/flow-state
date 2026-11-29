import { Menu } from "@base-ui/react/menu";
import { memo, useEffect } from "react";
import { mainInbox } from "./app.ts";
import { mailSearch, rowMenu } from "./mail-app.ts";
import { MailSearch } from "./machines/mail-search.ts";
import { RowMenu } from "./machines/row-menu.ts";
import type { Actor } from "../../src/index.ts";
import { handle, useActorByRef, useView } from "../../src/react/index.ts";
import { queryOf } from "./mail-dom.ts";

// The session fixture's mail screen as an app writes it with the React bridge (Presentation O4): a
// search form of plain elements and a Base UI menu per inbox row, which owns its own listeners.

/**
 * What the screen's own handlers report outside Flow, so a test sees whether they ran.
 */
export type Tracked = {
  readonly searches: Array<string>;
  readonly confirms: Array<string>;
  readonly builds: Array<string>;
};

/**
 * What a test plants in the screen: a submit button the machine disagrees with, or a row trigger
 * declared for another row.
 */
export type Planted = {
  readonly disableSubmit: boolean;
  readonly ariaDisabledSubmit: boolean;
  readonly declareFor: (id: string) => string;
};

/**
 * The screen as an app ships it.
 */
export const shipped: Planted = {
  disableSubmit: false,
  ariaDisabledSubmit: false,
  declareFor: (id) => id,
};

/**
 * The mail screen. `confirm` stands in for `window.confirm`.
 */
export function MailView({
  tracked,
  confirm,
  planted,
}: {
  readonly tracked: Tracked;
  readonly confirm: () => boolean;
  readonly planted: Planted;
}) {
  const search = useActorByRef(mailSearch, {});
  const menu = useActorByRef(rowMenu, {});
  const inbox = useActorByRef(mainInbox, {});
  const query = useView(search, (s) => s.memory.query);
  const openFor = useView(menu, (s) => (s.state === "OPEN" ? s.memory.openFor : null));
  const archived = useView(menu, (s) => s.memory.archived);
  const messages = useView(inbox, (s) => s.memory.messages);

  return (
    <main>
      <form
        {...handle(
          search,
          {
            onSubmit: MailSearch.E.Submitted.from((e) => {
              tracked.builds.push("Submitted");

              return { query: queryOf(e.currentTarget) };
            }),
          },
          {
            onSubmit: (e) => {
              e.preventDefault();

              if (!handle.presenting(e)) tracked.searches.push(query);
            },
          },
        )}
      >
        <input
          name="q"
          aria-label="search mail"
          value={query}
          {...handle(search, {
            onChange: MailSearch.E.QueryChanged.from((e) => {
              tracked.builds.push("QueryChanged");

              return { query: e.currentTarget.value };
            }),
          })}
        />
        <button
          type="submit"
          disabled={planted.disableSubmit}
          aria-disabled={planted.ariaDisabledSubmit}
        >
          Search
        </button>
      </form>
      <ul>
        {messages
          .filter((m) => !archived.includes(m.id))
          .map((m) => (
            <li key={m.id} data-row={m.id}>
              {m.from}
              <Menu.Root
                open={openFor === m.id}
                onOpenChange={handle.callback(
                  menu,
                  (open, details) => {
                    tracked.builds.push("onOpenChange");

                    if (open) return RowMenu.E.Open({ itemId: m.id });

                    return details.reason === "item-press"
                      ? null
                      : RowMenu.E.Close({ itemId: m.id, reason: details.reason });
                  },
                  { sends: [RowMenu.E.Open, RowMenu.E.Close], name: "onOpenChange" },
                )}
              >
                <Menu.Trigger
                  aria-label={`Actions for ${m.from}`}
                  {...handle.declare(menu, RowMenu.E.Open({ itemId: planted.declareFor(m.id) }))}
                >
                  ⋯
                </Menu.Trigger>
                <Menu.Portal>
                  <Menu.Positioner>
                    <Menu.Popup>
                      <Menu.Item
                        {...handle(
                          menu,
                          { onClick: RowMenu.E.Archive() },
                          {
                            onClick: (e) => {
                              tracked.confirms.push(m.id);

                              if (!handle.presenting(e) && !confirm()) handle.skip(e);
                            },
                          },
                        )}
                      >
                        Archive
                      </Menu.Item>
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.Root>
            </li>
          ))}
      </ul>
    </main>
  );
}

/**
 * A library that reports the row menu closing from an effect, as a focus-out callback does.
 */
export function OpenEcho({ tracked }: { readonly tracked: Tracked }) {
  const menu = useActorByRef(rowMenu, {});
  const open = useView(menu, (s) => s.state === "OPEN");

  const report = handle.callback(
    menu,
    (now: boolean) => {
      tracked.builds.push("echo");

      return now ? null : RowMenu.E.Close({ itemId: "m-7", reason: "focus-out" });
    },
    { sends: [RowMenu.E.Close], name: "onOpenChange" },
  );

  useEffect(() => report(open), [open]);

  return null;
}

/**
 * A row-menu button whose library-style callback, called untyped, produces an event outside its
 * `sends`.
 */
export function UnlistedButton() {
  const menu = useActorByRef(rowMenu, {});

  // Typed to allow Archive, as an untyped caller's list would be, while it lists Close alone.
  const sends: ReadonlyArray<typeof RowMenu.E.Close | typeof RowMenu.E.Archive> = [RowMenu.E.Close];
  const unlisted = handle.callback(menu, () => RowMenu.E.Archive(), { sends });

  return (
    <button type="button" onClick={() => unlisted()}>
      Unlisted
    </button>
  );
}

// The toolbar's dismiss button: its library reports a dismissal, which can close a menu.
function DismissButton() {
  const menu = useActorByRef(rowMenu, {});

  const dismissed = handle.callback(
    menu,
    (itemId: string) => RowMenu.E.Close({ itemId, reason: "toolbar" }),
    { sends: [RowMenu.E.Close], name: "onDismiss" },
  );

  return (
    <button type="button" onClick={() => dismissed("")}>
      Dismiss
    </button>
  );
}

/**
 * A toolbar shown only while every row menu is closed: its dismiss button is gone while one is
 * open.
 */
export function IdleToolbar() {
  const menu = useActorByRef(rowMenu, {});
  const idle = useView(menu, (s) => s.state === "CLOSED");

  return idle ? <DismissButton /> : null;
}

// One row whose menu reports its dismissal through a library callback; memo'd, so it renders again
// only when its own menu's state changes, and the frame's new context is what renders it then.
const MemoRow = memo(function MemoRow({ itemId }: { readonly itemId: string }) {
  const menu = useActorByRef(rowMenu, {});
  const open = useView(menu, (s) => s.state === "OPEN");

  const onOpenChange = handle.callback(
    menu,
    (next: boolean) => (next ? null : RowMenu.E.Close({ itemId, reason: "escape-key" })),
    { sends: [RowMenu.E.Close], name: "onOpenChange" },
  );

  return (
    <button type="button" data-open={String(open)} onClick={() => onOpenChange(false)}>
      Close {itemId}
    </button>
  );
});

/**
 * Bob's row as a memo'd component: a frame change elsewhere does not render it again.
 */
export function MemoRows() {
  return <MemoRow itemId="m-8" />;
}

// A memo'd row given its actor by prop that reads no Flow hook: a frame change does not render it,
// so it holds its callback with handle.useCallback.
const PropRow = memo(function PropRow({
  menu,
  itemId,
}: {
  readonly menu: Actor<typeof RowMenu>;
  readonly itemId: string;
}) {
  const onOpenChange = handle.useCallback(
    menu,
    (next: boolean) => (next ? null : RowMenu.E.Close({ itemId, reason: "escape-key" })),
    { sends: [RowMenu.E.Close], name: "onOpenChange" },
  );

  return (
    <button type="button" onClick={() => onOpenChange(false)}>
      Close {itemId}
    </button>
  );
});

/**
 * Bob's row as a memo'd component that gets its actor by prop and reads no Flow hook.
 */
export function PropRows() {
  const menu = useActorByRef(rowMenu, {});

  return <PropRow menu={menu} itemId="m-8" />;
}
