import type { Html } from "@effect/ui/html"
import { Badge as Pill } from "./Badge"
import * as Card from "./Card"

/**
 * Fails view-module-named-imports: it imports the view module Card.ts as a namespace, and renames Badge as it comes
 * in. Write import { Card } from "./Card" and import { Badge } from "./Badge".
 */
export const Panel = <M>(h: Html.H<M>) => Card.Card(h).children(Pill(h, "Neutral"))
