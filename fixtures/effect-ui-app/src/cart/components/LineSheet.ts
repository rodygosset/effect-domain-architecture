import { Html } from "@effect/ui/html"
import { OrderForm } from "../../ordering/components/OrderForm"

/** Fails check-program: a feature never imports another feature's components. */
export const LineSheet = Html.component({ name: "LineSheet" }).make({ view: (h) => h.div.children(OrderForm(h)) })
