import { Effect } from "effect"
import { Service as OrderStore } from "./OrderStore"
import { type Shape as LabelStoreShape } from "./LabelStore"

/** Fails prefer-namespace-imports: each import renames a member of a module of the project. */
export const invoiceCount = Effect.map(OrderStore.asEffect(), () => 0)

/** Lists no labels. */
export const noLabels: LabelStoreShape = { list: () => Effect.succeed([]) }
