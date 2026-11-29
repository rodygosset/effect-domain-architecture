import type { Html } from "@effect/ui/html"

/** Passes view-function-names: a view function named in CapitalCase, like a component. */
export const Card = <M>(h: Html.H<M>) => h.section.class("card")
