import type { Html } from "@effect/ui/html"

/** Fails view-module-names: callers import this type by name, so it holds the module's name. Name it ToolbarSize. */
export type Size = "Small" | "Large"

export const Toolbar = <M>(h: Html.H<M>, size: Size) => h.div.class(`toolbar-${size.toLowerCase()}`)

/** Fails view-module-names: an exported view function starts with the module's name. Name it ToolbarSeparator. */
export const Separator = <M>(h: Html.H<M>) => h.hr
