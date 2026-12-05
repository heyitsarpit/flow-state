// A test runner for `storeContract` that collects its cases, so a docs proof can run them as Effects.
export const storeCases: Array<() => Promise<void>> = [];

export const storeRunner = {
  describe: (_name: string, body: () => void) => body(),
  it: (_name: string, body: () => Promise<void>) => void storeCases.push(body),
};
