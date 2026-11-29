import { definePresentation } from "../../../src/host/testing/index.ts";
import { headerPresented } from "../stories/presented.ts";

/**
 * The workspace header: name the organisation, then ping the team badge.
 */
export const headerTour = definePresentation(headerPresented, {
  scenes: [
    { at: "header", caption: "Name the organisation" },
    { at: "named", caption: "Ping the team" },
  ],
});

/**
 * The header presentations, by export name.
 */
export const headerPresentations = { headerTour };
