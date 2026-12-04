// The slice of TanStack Query the Before examples use. The docs build does not install it, and the
// Befores are only type-checked here, never run.
type Mutation<Input> = {
  readonly mutate: (input: Input) => void;
  readonly reset: () => void;
  readonly isPending: boolean;
  readonly isSuccess: boolean;
  readonly error: Error | null;
};

type MutationOptions<Input> = {
  readonly mutationFn: (input: Input) => Promise<unknown>;
  readonly onSuccess?: () => void;
  readonly onError?: (error: Error) => void;
};

type QueryClient = {
  readonly invalidateQueries: (filter: { readonly queryKey: ReadonlyArray<string> }) => void;
};

// RETURN_TYPE: the stub's contract is the TanStack Query shape above, not what its body returns.
export const useMutation = <Input>(_options: MutationOptions<Input>): Mutation<Input> => {
  throw new Error("react-query.ts is a type stub");
};

// RETURN_TYPE: the stub's contract is the TanStack Query shape above, not what its body returns.
export const useQueryClient = (): QueryClient => {
  throw new Error("react-query.ts is a type stub");
};
