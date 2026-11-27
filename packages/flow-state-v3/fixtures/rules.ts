/**
 * Pure runtime run rules shared by fixture Stories and `flow.config.ts`.
 *
 * When the verdict and rules runtime builds land, the pure rule definitions are exported here
 * using `broken` instead of `breaches`, and Story options pass `runRules` directly.
 */
export const runRules: ReadonlyArray<never> = [];
