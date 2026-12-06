import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"

export const ListboxMessage = UiSchema.TaggedEnum({ PickedOption: {} })

/** Fails view-module-names: a component module's Schemas start with its name. Name it ListboxEvents. */
export const Events = UiSchema.TaggedEnum({ Picked: {} })

export const Listbox = Html.component({ name: "Listbox" }).make({ view: (h) => h.ul })
