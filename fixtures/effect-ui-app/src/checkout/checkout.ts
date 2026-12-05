import { Html } from "@effect/ui/html"

/** Fails check-naming: the folder names the component, so the module that makes it is checkout/component.ts. */
export const Component = Html.component({ name: "Checkout" }).make({ view: (h) => h.div })
