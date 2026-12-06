import { Route } from "@effect/ui"

/** The folders under pages/ follow these paths: a page sits in the folder its path's static segments name. */
export const AppRoute = Route.union({
	Home: Route.make("/"),
	Order: Route.make("/orders/:id"),
	NotFound: Route.make("/*"),
})
