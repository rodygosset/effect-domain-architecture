import type { Html } from "@effect/ui/html"

/** Fails view-function-names: a view function whose name starts in lowercase. Name it More. */
const moreView = <M>(h: Html.H<M>) => h.button.children("More")

/** Fails view-function-names: name the module's main view function View, so callers read Menu.View. */
export const view = <M>(h: Html.H<M>) => h.nav.children(moreView(h))
