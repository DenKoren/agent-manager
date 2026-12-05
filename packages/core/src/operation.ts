import type { Context } from './context.js';

/**
 * One library function. Each operation is in its own file in "operations/"
 * and is registered in "operations/index.ts".
 */
export interface Operation<I, O> {
  /** Name of the toolkit method. */
  readonly name: string;
  /** One line that tells what the operation does. */
  readonly summary: string;
  run(ctx: Context, input: I): Promise<O>;
}

export function defineOperation<I = void, O = void>(operation: Operation<I, O>): Operation<I, O> {
  return operation;
}

// biome-ignore lint/suspicious/noExplicitAny: the map holds operations of all input and output types.
export type OperationMap = Record<string, Operation<any, any>>;

/** The toolkit methods for a map of operations: each operation becomes `(input) => Promise<output>`. */
export type ToolkitOf<M extends OperationMap> = {
  [K in keyof M]: M[K] extends Operation<infer I, infer O> ? (input: I) => Promise<O> : never;
};

export function bindOperations<M extends OperationMap>(ctx: Context, operations: M): ToolkitOf<M> {
  const toolkit: Record<string, (input: unknown) => Promise<unknown>> = {};
  for (const [key, operation] of Object.entries(operations)) {
    toolkit[key] = (input: unknown) => operation.run(ctx, input);
  }
  return toolkit as ToolkitOf<M>;
}
