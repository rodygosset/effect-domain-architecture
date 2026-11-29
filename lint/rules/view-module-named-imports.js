import { isEffectUiFrontend, viewModuleAt } from "../project.js"
import { resolverFor } from "../resolve.js"

/** The name a specifier imports or exports, which a string literal may spell. */
const nameOf = (node) => (node.type === "Identifier" ? node.name : node.value)

/** The import to write instead: the module's main view function first, then its other view functions. */
function namedImport(viewModule, source, keyword) {
	const views = viewModule.exports.filter((entry) => entry.isView).map((entry) => entry.name)
	const names = [
		...views.filter((name) => name === viewModule.name),
		...views.filter((name) => name !== viewModule.name),
	]
	const shown = names.length > 3 ? [...names.slice(0, 3), "…"] : names
	return `${keyword} { ${shown.join(", ")} } from "${source}"`
}

const guide = `Effect UI's guide says of a component's Schemas: "Import them by name. Never import a component's module as a namespace." Its kit names every export for its module, as Button.ts exports Button and Dialog.ts exports DialogTrigger, so a name alone says where it comes from.`

const rule = {
	meta: {
		type: "suggestion",
		docs: {
			description:
				"Import a view module, a module of an Effect UI frontend that exports a view function and makes no component, by name: `import { Button, ButtonLink } from './button'`, never `import * as Button`. Re-export it with `export * from` or by name, never `export * as`, and never rename one of its exports on the way. Applies only when the project's frontend is Effect UI.",
		},
		schema: [],
	},
	create(context) {
		if (!isEffectUiFrontend) return {}
		const resolve = resolverFor(context.cwd)
		function viewModuleFor(source) {
			if (typeof source !== "string") return undefined
			const target = resolve(source, context.filename)
			return target?.isProjectModule === true ? viewModuleAt(target.file) : undefined
		}
		function checkRenames(source, specifiers, keyword, viewModule) {
			for (const specifier of specifiers) {
				const outer = nameOf(keyword === "import" ? specifier.local : specifier.exported)
				const inner = nameOf(keyword === "import" ? specifier.imported : specifier.local)
				if (inner !== "default" && outer !== inner)
					context.report({
						node: specifier,
						message: `Do not rename ${inner} as ${outer} on ${keyword}. "${source}" is a view module, whose exports already carry its name ${viewModule.name}. ${guide} ${keyword === "import" ? "Import" : "Re-export"} ${inner} as it is. See docs/NAMING.md, View functions.`,
					})
			}
		}
		return {
			ImportDeclaration(node) {
				const viewModule = viewModuleFor(node.source.value)
				if (viewModule === undefined) return
				for (const specifier of node.specifiers)
					if (specifier.type === "ImportNamespaceSpecifier")
						context.report({
							node: specifier,
							message: `Do not import the view module "${node.source.value}" as a namespace. ${guide} Write ${namedImport(viewModule, node.source.value, "import")}. See docs/NAMING.md, View functions.`,
						})
				checkRenames(
					node.source.value,
					node.specifiers.filter((specifier) => specifier.type === "ImportSpecifier"),
					"import",
					viewModule
				)
			},
			ExportAllDeclaration(node) {
				if (node.exported === null) return
				const viewModule = viewModuleFor(node.source.value)
				if (viewModule === undefined) return
				context.report({
					node,
					message: `Do not re-export the view module "${node.source.value}" as the namespace ${nameOf(node.exported)}. ${guide} Write export * from "${node.source.value}", or ${namedImport(viewModule, node.source.value, "export")}. See docs/NAMING.md, View functions.`,
				})
			},
			ExportNamedDeclaration(node) {
				if (node.source == null) return
				const viewModule = viewModuleFor(node.source.value)
				if (viewModule !== undefined) checkRenames(node.source.value, node.specifiers, "export", viewModule)
			},
		}
	},
}

export default rule
