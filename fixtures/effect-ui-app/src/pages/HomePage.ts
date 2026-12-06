import { Html } from "@effect/ui/html"
import * as LineSheet from "../cart/components/LineSheet"

/** Fails view-module-named-imports: a component module is imported by name, as import { LineSheet }. */
export const HomePage = Html.component({ name: "HomePage" }).make({ view: (h) => LineSheet.LineSheet(h) })
