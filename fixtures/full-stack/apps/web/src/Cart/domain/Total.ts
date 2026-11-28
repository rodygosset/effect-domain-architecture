import { make as makeOrder } from "@acme/ordering/domain/Order"

/** Fails prefer-namespace-imports: it renames a member of a module the tsconfig paths reach. */
export const total = makeOrder("total")
