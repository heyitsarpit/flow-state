import { useState } from "react";
import type { App, RuntimeSetup } from "../../src/index.ts";
import { FlowProvider, useActorByRef, useView } from "../../src/react/index.ts";
import { coreTeam } from "./app.ts";
import { Team } from "./machines/team.ts";
import { TeamBadge, WorkspaceHeader } from "./workspace-view.tsx";

/**
 * The team's settings bar: one button that gives the team its default name.
 *
 * **When to use**
 *
 * Above the {@link WorkspaceHeader}, which renames the team from its own input.
 */
export function TeamSettings() {
  const team = useActorByRef(coreTeam, {});
  const name = useView(team, (s) => s.memory.name);

  return (
    <nav data-settings-team={name}>
      <button type="button" onClick={() => team.send(Team.E.Rename({ name: "Platform" }))}>
        Use the default name
      </button>
    </nav>
  );
}

/**
 * The settings bar, which the user may close, above the workspace header and the team's badge.
 *
 * **When to use**
 *
 * Inside a {@link FlowProvider} given a Runtime the app readies itself.
 */
export function SettingsShell({ closable }: { readonly closable: boolean }) {
  const [open, setOpen] = useState(true);

  return (
    <>
      {open ? <TeamSettings /> : null}
      {closable ? (
        <button type="button" onClick={() => setOpen(false)}>
          Close settings
        </button>
      ) : null}
      <WorkspaceHeader showBadge={false} ensureGuest={false} />
      <TeamBadge />
    </>
  );
}

/**
 * The workspace with its settings bar first, under one {@link FlowProvider} given a setup.
 *
 * **When to use**
 *
 * The boot queue's checks: the settings bar's handle attaches before the header's, though the user
 * may click the header first.
 */
export function SettingsPage<R, A extends App>({
  setup,
  closable,
}: {
  readonly setup: RuntimeSetup<R, A>;
  readonly closable: boolean;
}) {
  return (
    <FlowProvider setup={setup}>
      <SettingsShell closable={closable} />
    </FlowProvider>
  );
}
