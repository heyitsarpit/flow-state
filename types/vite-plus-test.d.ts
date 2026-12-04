declare module "vite-plus/test" {
  export type TestContext = { readonly skip: (note?: string) => never };
  type TestBody = (context: TestContext) => void | Promise<void>;
  type Declare = (name: string, body: TestBody, timeout?: number) => void;
  type TestApi = Declare & { readonly skipIf: (condition: boolean) => Declare };
  type ItApi = TestApi & { readonly fails: Declare };

  interface AsyncMatchers {
    toBe(expected: unknown): Promise<void>;
    toEqual(expected: unknown): Promise<void>;
    toThrow(expected?: unknown): Promise<void>;
  }

  interface Matchers {
    readonly not: Matchers;
    readonly rejects: AsyncMatchers;
    readonly resolves: AsyncMatchers;
    toBe(expected: unknown): void;
    toBeDefined(): void;
    toBeGreaterThan(expected: number): void;
    toBeGreaterThanOrEqual(expected: number): void;
    toBeNull(): void;
    toBeTypeOf(expected: string): void;
    toBeUndefined(): void;
    toContain(expected: unknown): void;
    toContainEqual(expected: unknown): void;
    toEqual(expected: unknown): void;
    toHaveLength(expected: number): void;
    toHaveProperty(expected: string): void;
    toMatchFileSnapshot(path: string): Promise<void>;
    toMatchObject(expected: unknown): void;
    toThrow(expected?: unknown): void;
  }

  interface ExpectApi {
    (actual: unknown): Matchers;
    any(expected: unknown): unknown;
    arrayContaining(expected: readonly unknown[]): unknown;
    objectContaining(expected: object): unknown;
  }

  // Values the config's `provide` gives the tests, declared by merging into this interface.
  export interface ProvidedContext {}

  export { expectTypeOf } from "expect-type";
  export const inject: <K extends keyof ProvidedContext>(key: K) => ProvidedContext[K];
  export const afterEach: (body: () => void | Promise<void>) => void;  export const describe: TestApi;
  export const expect: ExpectApi;
  export const it: ItApi;
  // Only a fresh module registry, for a test that loads a second copy of a package; no mocking.
  export const vi: { readonly resetModules: () => void };
}
