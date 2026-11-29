/** The app's own views. A view module is re-exported with a bare export * or by name, any other as a namespace. */
export * as Button from "./button"
export * from "./card"
export { Badge, BadgeCount } from "./badge"
/** Fails view-module-named-imports: a view module is re-exported by name, never as a namespace. */
export * as Toolbar from "./toolbar"
