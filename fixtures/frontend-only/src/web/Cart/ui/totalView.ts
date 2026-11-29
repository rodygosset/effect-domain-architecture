import type { Html } from "@effect/ui/html"

/** Passes view-function-names: this project doesn't depend on @effect/ui, so the rule is off. */
export const totalView = <M>(h: Html.H<M>, total: string) => h.p.children(total)
