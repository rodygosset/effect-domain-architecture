import type { Html } from "@effect/ui/html"

/** Fails view-function-names: a private view function named in lowercase. Name it More. */
const moreView = <M>(h: Html.H<M>) => h.button.children("More")

export const Menu = <M>(h: Html.H<M>) => h.nav.children(moreView(h))
