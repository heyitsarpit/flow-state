import { Menu } from "@base-ui/react/menu";
import { mainInbox } from "../../../fixtures/session/app.ts";
import { mailSearch, rowMenu } from "../../../fixtures/session/mail-app.ts";
import { MailSearch } from "../../../fixtures/session/machines/mail-search.ts";
import { RowMenu } from "../../../fixtures/session/machines/row-menu.ts";
import { useActorByRef, useView } from "../../../src/react/index.ts";
import { queryOf } from "./mail-dom.ts";
import { handle } from "./react.ts";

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
