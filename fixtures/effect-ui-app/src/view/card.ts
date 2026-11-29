import type { Html } from "@effect/ui/html"
import { Badge } from "./badge"

/** Passes view-function-names and view-module-names: the module's main view function, named after it. */
export const Card = <M>(h: Html.H<M>) => h.section.class("card")

/** Passes view-module-named-imports: it imports the view module badge.ts by name. */
export const CardFlag = <M>(h: Html.H<M>) => Card(h).children(Badge(h, "Warning"))
