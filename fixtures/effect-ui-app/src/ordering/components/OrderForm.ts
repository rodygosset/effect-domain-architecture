import { Component } from "@effect/ui"
import { Html } from "@effect/ui/html"

/** Effect UI's own naming: the component without its Layers, then the component callers mount. */
export const OrderFormNoDeps = Html.component({ name: "OrderForm" }).make({ view: (h) => h.form })

export const OrderForm = OrderFormNoDeps.pipe(Component.provide())
