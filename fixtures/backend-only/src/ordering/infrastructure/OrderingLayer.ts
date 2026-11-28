import * as Layer from "effect/Layer"
import * as Live from "../application/OrderStore"
import * as OrderStoreLayer from "../application/OrderStore"

/**
 * Fails check-naming: a context module named `*Layer`, read as `OrderingLayer.layer`. Fails no-banned-names: the
 * namespaces `Live` and `OrderStoreLayer`.
 */
export const layer = Layer.merge(
	Layer.succeed(Live.Service, Live.empty),
	Layer.succeed(OrderStoreLayer.Service, OrderStoreLayer.empty)
)
