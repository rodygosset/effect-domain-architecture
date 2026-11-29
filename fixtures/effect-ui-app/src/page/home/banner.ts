import type { Html } from "@effect/ui/html"
import { BadgeCount, Card } from "../../view"

/** Passes view-module-named-imports: it imports the view modules' functions by name, through the folder's barrel. */
export const Banner = <M>(h: Html.H<M>, count: number) => Card(h).children(BadgeCount(h, count))
