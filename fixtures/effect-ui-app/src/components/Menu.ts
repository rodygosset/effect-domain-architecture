import type { Html } from "@effect/ui/html"

/** Fails view-function-names: an exported view function named in lowercase. Name it MenuMore. */
export const moreView = <M>(h: Html.H<M>) => h.button.children("More")

/**
 * Fails check-program's local-view-names: a view function the module keeps to itself is camelCase, named for what it
 * draws, with no View suffix. Name it separator.
 */
const separatorView = <M>(h: Html.H<M>) => h.hr

export const Menu = <M>(h: Html.H<M>) => h.nav.children(moreView(h), separatorView(h))
