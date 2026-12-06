/** Fails prefer-namespace-imports: no other import here reads as CartTotals, so the namespace is CartTotals. */
import * as Totals from "../cart/cartTotals"

export const summary = Totals.sum
