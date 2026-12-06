import { Query } from "@effect/ui"
import { Listbox } from "../kit/Listbox"
import * as Cart from "../domain/cart"

/** Fails check-program: a query imports domain/, queries/, api/ and services/, never kit/. */
export class ListLines extends Query.Service<ListLines>()("ListLines", {}) {}

export const used = [Listbox, Cart]
