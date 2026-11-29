import type { Html } from "@effect/ui/html"

/** Fails view-function-names: a private view function named in lowercase. Name it More. */
const moreView = <M>(h: Html.H<M>) => h.button.children("More")

/** Fails view-function-names: the module's main view function takes the module's name. Name it Menu. */
export const view = <M>(h: Html.H<M>) => h.nav.children(moreView(h))
