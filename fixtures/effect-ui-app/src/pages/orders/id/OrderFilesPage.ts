import { Html } from "@effect/ui/html"

/** Fails check-naming: a param segment gets no folder, so no route names pages/orders/id/. */
export const OrderFilesPage = Html.component({ name: "OrderFilesPage" }).make({ view: (h) => h.div })
