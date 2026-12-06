import type { BadgeTone } from "../components/Badge"

/** Fails check-program: domain/ imports only packages and other domain modules, never a component. */
export type LineTone = BadgeTone

/** A line of the cart, by product code. */
export const makeLine = (code: string) => ({ code })
