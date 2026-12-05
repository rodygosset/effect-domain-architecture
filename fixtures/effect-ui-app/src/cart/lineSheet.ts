import { Html } from "@effect/ui/html"

/** Fails check-naming: a component with a Scene test lives in cart/lineSheet/, beside its tests. */
export const Component = Html.component({ name: "LineSheet" }).make({ view: (h) => h.div })
