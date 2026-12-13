import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from "convex/server"
import type { MutationCtx } from "../convex/_generated/server"

// Convex's registration object retains the handler at runtime. Use the generated
// reference for its public signature while substituting a local database adapter.
export function handlerFor<
  Ref extends FunctionReference<"query" | "mutation", "public" | "internal">,
>(registered: unknown, _reference: Ref) {
  return (
    registered as {
      _handler(
        ctx: MutationCtx,
        args: FunctionArgs<Ref>
      ): Promise<FunctionReturnType<Ref>>
    }
  )._handler
}
