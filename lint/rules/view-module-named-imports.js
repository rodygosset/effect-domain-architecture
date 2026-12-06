import { isEffectUiFrontend, uiModuleAt, viewReexportsAt } from "../project.js"
import { resolverFor } from "../resolve.js"

/** The name a specifier imports or exports, which a string literal may spell. */
const nameOf = (node) => (node.type === "Identifier" ? node.name : node.value)

/**
 * The import to write instead: the module's main export first, then its other view functions, or for a component
 * module its other exports that carry its name, as `NoteEditorMessage`.
 */
function namedImport(viewModule, source, keyword) {
	const views = viewModule.exports
		.filter((entry) =>
			viewModule.kind === "component" ? entry.name.startsWith(viewModule.name) || entry.isView : entry.isView
		)
		.map((entry) => entry.name)
	const names = [
		...views.filter((name) => name === viewModule.name),
		...views.filter((name) => name !== viewModule.name),
	]
	const shown = names.length > 3 ? [...names.slice(0, 3), "…"] : names
	return `${keyword} { ${shown.join(", ")} } from "${source}"`
}

const guide = `Effect UI names every export for its module, as Button.ts exports Button and ButtonProps and NoteEditor.ts exports NoteEditor and NoteEditorMessage, so a name alone says where it comes from.`

const rule = {
	meta: {
		type: "suggestion",
		docs: {
			description:
				"Import a module drawn with `h`, a module of an Effect UI frontend that makes a component or exports a view function, by name: `import { NoteEditor, NoteEditorMessage } from './NoteEditor'` and `import { Button, ButtonLink } from './Button'`, never `import * as NoteEditor`. Re-export it with `export * from` or by name, never `export * as`, and never rename one of its exports on the way, even through a barrel. A barrel that re-exports such a module is imported by name too. Applies only when the project's frontend is Effect UI.",
		},
		schema: [],
	},
	create(context) {
		if (!isEffectUiFrontend) return {}
		const resolve = resolverFor(context.cwd)
		function viewModuleFor(source) {
			if (typeof source !== "string") return undefined
			const target = resolve(source, context.filename)
			return target?.isProjectModule === true ? uiModuleAt(target.file) : undefined
		}
		/** What a barrel re-exports from component and view modules, when `source` names such a barrel. */
		function barrelFor(source) {
			if (typeof source !== "string") return undefined
			const target = resolve(source, context.filename)
			return target?.isProjectModule === true ? viewReexportsAt(target.file, resolve) : undefined
		}
		/**
		 * Reports each specifier that renames an export of a component or view module. `moduleOf` gives that module's
		 * name for an export, or `undefined` for a name that comes from elsewhere.
		 */
		function checkRenames(source, specifiers, keyword, moduleOf) {
			for (const specifier of specifiers) {
				const outer = nameOf(keyword === "import" ? specifier.local : specifier.exported)
				const inner = nameOf(keyword === "import" ? specifier.imported : specifier.local)
				const module = moduleOf(inner)
				if (inner !== "default" && outer !== inner && module !== undefined)
					context.report({
						node: specifier,
						message: `Do not rename ${inner} as ${outer} on ${keyword}. ${inner} comes from a module drawn with h, whose exports already carry its name ${module}. ${guide} ${keyword === "import" ? "Import" : "Re-export"} ${inner} as it is from "${source}". See docs/NAMING.md, Import a component or view module by name.`,
					})
			}
		}
		/**
		 * Checks an import or a re-export of a module that is not drawn with `h` but may be a barrel of component and view
		 * modules.
		 */
		function checkBarrel(node, keyword) {
			const barrel = barrelFor(node.source.value)
			if (barrel === undefined) return
			const named = node.specifiers.filter((specifier) =>
				keyword === "import" ? specifier.type === "ImportSpecifier" : true
			)
			checkRenames(node.source.value, named, keyword, (name) => barrel.names.get(name))
			if (keyword !== "import") return
			const shown = [...new Set(barrel.modules)]
			const names = [...barrel.names.keys()].slice(0, 2)
			const example =
				names.length === 0 ? "" : `, as in import { ${names.join(", ")} } from "${node.source.value}"`
			for (const specifier of node.specifiers)
				if (specifier.type === "ImportNamespaceSpecifier")
					context.report({
						node: specifier,
						message: `Do not import "${node.source.value}" as a namespace. It re-exports the module${shown.length > 1 ? "s" : ""} drawn with h ${shown.slice(0, 3).join(", ")}${shown.length > 3 ? ", …" : ""}. ${guide} Import what you use by name${example}. See docs/NAMING.md, Import a component or view module by name.`,
					})
		}
		return {
			ImportDeclaration(node) {
				const viewModule = viewModuleFor(node.source.value)
				if (viewModule === undefined) return checkBarrel(node, "import")
				for (const specifier of node.specifiers)
					if (specifier.type === "ImportNamespaceSpecifier")
						context.report({
							node: specifier,
							message: `Do not import the ${viewModule.kind} module "${node.source.value}" as a namespace. ${guide} Write ${namedImport(viewModule, node.source.value, "import")}. See docs/NAMING.md, Import a component or view module by name.`,
						})
				checkRenames(
					node.source.value,
					node.specifiers.filter((specifier) => specifier.type === "ImportSpecifier"),
					"import",
					() => viewModule.name
				)
			},
			ExportAllDeclaration(node) {
				if (node.exported === null) return
				const viewModule = viewModuleFor(node.source.value)
				if (viewModule === undefined) return
				context.report({
					node,
					message: `Do not re-export the ${viewModule.kind} module "${node.source.value}" as the namespace ${nameOf(node.exported)}. ${guide} Write export * from "${node.source.value}", or ${namedImport(viewModule, node.source.value, "export")}. See docs/NAMING.md, Import a component or view module by name.`,
				})
			},
			ExportNamedDeclaration(node) {
				if (node.source == null) return
				const viewModule = viewModuleFor(node.source.value)
				if (viewModule === undefined) checkBarrel(node, "export")
				else checkRenames(node.source.value, node.specifiers, "export", () => viewModule.name)
			},
		}
	},
}

export default rule
