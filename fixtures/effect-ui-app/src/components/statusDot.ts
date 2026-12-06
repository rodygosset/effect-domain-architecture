import type { Html } from "@effect/ui/html"

/** Fails check-naming: a module drawn with h is PascalCase, named for its main export: StatusDot.ts. */
export const StatusDot = <M>(h: Html.H<M>) => h.span.class("dot")
