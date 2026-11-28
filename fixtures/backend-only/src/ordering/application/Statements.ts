import { type Context as EffectContext, Effect } from "effect"
import * as LabelStore from "./LabelStore"
import { countLabels } from "./Labels"
import * as OrderStore from "./OrderStore"

/** Passes prefer-namespace-imports: it renames only a package's member, and reads each service through its module. */
export const statementCount = Effect.map(OrderStore.Service.asEffect(), () => 0)

/** The label store's key, read through its module. */
export const labelStoreKey: EffectContext.Key<LabelStore.Service, LabelStore.Shape> = LabelStore.Service

/** Counts the labels of a list of names. */
export const labelCount = countLabels
