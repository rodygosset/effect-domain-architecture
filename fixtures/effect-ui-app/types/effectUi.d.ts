// The few types of Effect UI the fixture's type-aware checks read: its nodes, its builders and a component's
// definition. The real package isn't installed here.
declare module "@effect/ui" {
	export namespace View {
		interface Element<Msg> {
			readonly _tag: "Element"
			readonly children: ReadonlyArray<Node<Msg>>
		}
		interface Text {
			readonly _tag: "Text"
			readonly text: string
		}
		interface Child<Msg> {
			readonly _tag: "Child"
			readonly onEmit: (events: never) => Msg | undefined
		}
		type Node<Msg> = Element<Msg> | Text | Child<Msg>
		type Input<Msg> = Node<Msg> | ElementBuilder<Msg> | string | false | null | undefined
		interface ElementBuilder<Msg> {
			readonly "~With"?: ElementBuilder<Msg>
			class(...names: ReadonlyArray<string>): ElementBuilder<Msg>
			children(...children: ReadonlyArray<Input<Msg>>): ElementBuilder<Msg>
			(...children: ReadonlyArray<Input<Msg>>): Element<Msg>
		}
	}
	export namespace Component {
		const provide: () => <A>(component: A) => A
	}
	export const Query: { readonly Service: <A>() => (name: string, options: object) => new () => A }
	export const Route: { readonly make: (path: string) => string }
	export const UiSchema: { readonly TaggedEnum: (cases: object) => object }
}

declare module "@effect/ui/html" {
	import type { View } from "@effect/ui"

	type Tag = "button" | "div" | "form" | "hr" | "li" | "nav" | "p" | "section" | "span" | "ul"

	export namespace Html {
		type H<M> = { readonly [Name in Tag]: View.ElementBuilder<M> }
		interface Component<M> {
			(h: H<M>): View.Child<M>
			pipe<B>(f: (component: Component<M>) => B): B
		}
		interface Def<M, Model> {
			make(parts: { readonly view: (h: H<M>, model: Model) => View.Input<M> }): Component<M>
			view<F extends (h: H<M>, model: Model) => View.Input<M>>(view: F): F
			fragment<F extends (h: H<M>, ...args: ReadonlyArray<never>) => View.Input<M>>(fragment: F): F
		}
		const component: (options: { readonly name: string }) => Def<never, never>
	}
}
