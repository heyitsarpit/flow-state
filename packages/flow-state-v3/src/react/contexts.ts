import { createContext, useContext } from "react";
import type { Overlays } from "../host/react-overlay.ts";
import type { ProviderEntry } from "../host/owners/react-pool.ts";
import { missingProvider } from "../host/react.ts";

/**
 * The provider entry the hooks read: its Runtime and boot state; null outside a provider.
 */
export const ProviderContext = createContext<ProviderEntry | null>(null);

/**
 * The server payloads above a component, nearest first.
 */
export const OverlayContext = createContext<Overlays>([]);

/**
 * The nearest provider's entry, refusing a hook called outside one with `InvalidConfiguration`.
 */
export const useProviderEntry = (hook: string) => {
  const entry = useContext(ProviderContext);

  return entry ?? missingProvider(hook);
};
