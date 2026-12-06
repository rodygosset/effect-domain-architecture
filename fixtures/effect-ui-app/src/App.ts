import { Html } from "@effect/ui/html"
import { HomePage } from "./pages/HomePage"
import { OrderPage } from "./pages/orders/OrderPage"

/** The root component. It is the one module that imports pages. */
export const App = Html.component({ name: "App" }).make({ view: (h) => h.main.children(HomePage(h), OrderPage(h)) })
