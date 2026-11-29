import type { ReactNode } from "react";
import { Hydrate, type HydrateProps, useActorByRef, useView } from "../../../src/react/index.ts";
import { acme, guestSession } from "../app.ts";
import { PlanBadge } from "../billing-view.tsx";

/**
 * The workspace as a server streams it: the layout's payload around the whole shell, and the
 * billing page's own payload, captured later in the same request, around the page.
 *
 * **When to use**
 *
 * As the workspace's billing route, inside the workspace's FlowProvider.
 */
export function WorkspaceShell({
  layout,
  page,
  children,
}: {
  readonly layout: HydrateProps["payload"];
  readonly page: HydrateProps["payload"];
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- React passes children as the element's third argument
  readonly children?: ReactNode;
}) {
  return (
    <Hydrate payload={layout}>
      <OrgName />
      <main>
        <Hydrate payload={page}>
          <PlanBadge />
          {children}
        </Hydrate>
      </main>
    </Hydrate>
  );
}

/**
 * The org's name in the header. It holds the org while mounted.
 */
export function OrgName() {
  const org = useActorByRef(acme, {});
  const name = useView(org, (s) => s.memory.name);

  return <h1 data-org={name}>{name}</h1>;
}

/**
 * The guest's banner: the org the guest's session is wired to, by name.
 */
export function GuestBanner() {
  const session = useActorByRef(guestSession, {});
  const org = useView(session, (s) => s.context.org);

  return <p data-guest-org={org}>Visiting {org}</p>;
}
