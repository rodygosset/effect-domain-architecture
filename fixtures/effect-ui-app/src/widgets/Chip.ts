import type { Html } from "@effect/ui/html"

/** Fails check-naming: widgets/ is no folder of the app's root, and no feature. */
export const Chip = <M>(h: Html.H<M>) => h.span.class("chip")
