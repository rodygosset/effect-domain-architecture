import { Effect } from "effect"
import { Service } from "./OrderStore"

/** Fails prefer-namespace-imports: `Service` imported by name doesn't say which service it is. */
export const billCount = Effect.map(Service.asEffect(), () => 0)
