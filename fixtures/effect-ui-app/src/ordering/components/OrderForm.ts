import { Component } from "@effect/ui"
import { Html } from "@effect/ui/html"

const OrderFormDef = Html.component({ name: "OrderForm" })

/** Fails check-program's local-view-names: a fragment is camelCase, with no View suffix. Name it totalLine. */
const totalLineView = OrderFormDef.fragment((h, total: number) => h.p(String(total)))

/** Passes local-view-names: a component's own view may end in View, as Effect UI's noteEditorView. */
const orderFormView = OrderFormDef.view((h) => h.form.children(totalLineView(h, 1)))

/** Effect UI's own naming: the component without its Layers, then the component callers mount. */
export const OrderFormNoDeps = OrderFormDef.make({ view: orderFormView })

export const OrderForm = OrderFormNoDeps.pipe(Component.provide())
