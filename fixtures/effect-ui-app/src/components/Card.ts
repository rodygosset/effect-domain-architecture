import type { Html } from "@effect/ui/html"
import { sum } from "../cart/cartTotals"
import { Badge } from "./Badge"

/** Passes view-function-names and view-module-names: the module's main view function, named after it. */
export const Card = <M>(h: Html.H<M>) => h.section.class("card")

/**
 * Passes view-module-named-imports: it imports the view module Badge.ts by name. Fails check-program: cartTotals.ts is
 * a camelCase module of the app, so it is read through its namespace.
 */
export const CardFlag = <M>(h: Html.H<M>) => Card(h).children(Badge(h, "Warning"), String(sum([1])))
