import * as Layer from "effect/Layer"
import * as OrderStore from "../application/OrderStore"

/** Passes no-banned-names: `Layer` is Effect's module, and callers read this module's default as `Ordering.layer`. */
export const layer = Layer.succeed(OrderStore.Service, OrderStore.empty)
