import { Html } from "@effect/ui/html"

/** The folder names the component, and component.ts makes it. Callers read it as OrderForm. */
export const Component = Html.component({ name: "OrderForm" }).make({ view: (h) => h.div })
