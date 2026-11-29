import type { Html } from "@effect/ui/html"
import { Badge as Pill } from "./badge"
import * as Card from "./card"

/**
 * Fails view-module-named-imports: it imports the view module card.ts as a namespace, and renames Badge as it comes
 * in. Write import { Card } from "./card" and import { Badge } from "./badge".
 */
export const Panel = <M>(h: Html.H<M>) => Card.Card(h).children(Pill(h, "Neutral"))
