import { app, runtimeSetup } from "../../src/index.ts";
import { StepperMachine } from "./machines/stepper.ts";

/**
 * The number input app: its field, a local actor each view makes, nothing persisted, no services.
 */
export const numberApp = app({ id: "number-input", machines: { stepper: StepperMachine } });

/**
 * The number input's setup: no store and no services.
 */
export const numberSetup = runtimeSetup({ app: numberApp });
