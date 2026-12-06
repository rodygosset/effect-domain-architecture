import type { Html } from "@effect/ui/html"

/** Passes view-module-names: every export holds the module's name, and its main view function is Badge. */
export type BadgeTone = "Neutral" | "Warning"

export const toBadgeClassName = (tone: BadgeTone) => `badge badge-${tone.toLowerCase()}`

export const Badge = <M>(h: Html.H<M>, tone: BadgeTone) => h.span.class(toBadgeClassName(tone))

export const BadgeCount = <M>(h: Html.H<M>, count: number) => Badge(h, "Neutral").children(String(count))
