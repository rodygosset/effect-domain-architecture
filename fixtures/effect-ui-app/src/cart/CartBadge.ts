import type { Html } from "@effect/ui/html"

/** Fails check-naming: a feature keeps what it draws in its components/ folder. */
export const CartBadge = <M>(h: Html.H<M>) => h.span.class("cart")
