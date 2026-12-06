import type { Html } from "@effect/ui/html"
import { Html as UiHtml } from "@effect/ui/html"
import { OrderForm } from "../../ordering/components/OrderForm"
import { HomePage } from "../HomePage"

/**
 * Fails check-program: a page module makes only its page component, a page never imports another page, and a view
 * function the module keeps to itself is camelCase.
 */
const Summary = <M>(h: Html.H<M>) => h.p

export const OrderPage = UiHtml.component({ name: "OrderPage" }).make({
	view: (h) => h.div.children(Summary(h), OrderForm(h), HomePage(h)),
})
