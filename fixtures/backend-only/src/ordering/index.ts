export * as Order from "./domain/Order"
// Fails no-banned-names: callers would read `OrderingLayer.layer`.
export * as OrderingLayer from "./infrastructure/OrderingLayer"
