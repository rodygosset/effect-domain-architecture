import path from "node:path"
import { moduleNamesAt, viewModuleAt, viewReexportsAt } from "../project.js"
import { resolverFor } from "../resolve.js"

/** Names a service module exports, which say nothing once they leave it: `Orders.Service`, never `Service`. */
const serviceMembers = new Set(["Service", "Shape"])

/**
 * Whether a specifier names a module of this project: a relative path, a `#` import from a `package.json`, a `paths`
 * alias of the `tsconfig.json` beside `.oxlintrc.json`, or a workspace package, which resolves outside `node_modules`.
 */
function isProjectModuleFor(cwd) {
	const resolve = resolverFor(cwd)
	return (specifier, containingFile) =>
		specifier.startsWith(".") ||
		specifier.startsWith("#") ||
		resolve(specifier, containingFile)?.isProjectModule === true
}

/**
 * The namespace a specifier reads as when it resolves to no file: its file name, or its folder's for an index, in
 * PascalCase.
 */
function specifierNamespaceOf(specifier) {
	const parts = specifier.split("/").filter((part) => part !== "" && part !== "." && part !== "..")
	const last = parts.at(-1)?.replace(/\.[cm]?[jt]sx?$/, "")
	const base = (last === "index" ? parts.at(-2) : last)?.replace(/^[#@]/, "") ?? "Module"
	const words = base.split(/[^A-Za-z0-9]+/).filter((word) => word !== "")
	return words.map((word) => `${word[0].toUpperCase()}${word.slice(1)}`).join("") || "Module"
}

/** The name a specifier imports or exports, which a string literal may spell, as in `export { "a-b" as c }`. */
const nameOf = (node) => (node.type === "Identifier" ? node.name : node.value)

const rule = {
	meta: {
		type: "suggestion",
		docs: {
			description:
				"Read another module of the project through a namespace. Renaming a member of it as it comes in (`import { NotFoundError as OrderNotFoundError } from './Order'`) invents a second name for it, and `Service` or `Shape` imported by name loses the module that says which service it is. Packages from node_modules may still be renamed. A view module of an Effect UI frontend, and what a barrel re-exports from one, is imported by name instead, which `view-module-named-imports` checks.",
		},
		schema: [],
	},
	create(context) {
		const isProjectModule = isProjectModuleFor(context.cwd)
		const resolve = resolverFor(context.cwd)
		/** A view module of an Effect UI frontend, which is imported by name instead. */
		function isViewModule(source) {
			const target = resolve(source, context.filename)
			return target?.isProjectModule === true && viewModuleAt(target.file) !== undefined
		}
		/** The names a barrel re-exports from view modules, which are imported by name and without an alias instead. */
		function viewNamesOf(source) {
			const target = resolve(source, context.filename)
			return target?.isProjectModule === true ? viewReexportsAt(target.file, resolve)?.names : undefined
		}
		function check(node, source, specifiers, keyword) {
			if (typeof source !== "string" || !isProjectModule(source, context.filename) || isViewModule(source)) return
			const viewNames = viewNamesOf(source)
			// A module whose file name another module of its package shares reads as its folder's and file's names:
			// import * as InventoryQueries from "#app/inventory/queries". A component.ts reads as its folder: import * as
			// TeamSheet from "./teamSheet/component". An entry reads as the specifier names it.
			const target = resolve(source, context.filename)
			const namespace =
				target?.isProjectModule === true && !/^index\.[cm]?[jt]sx?$/.test(path.basename(target.file))
					? moduleNamesAt(target.file)[0]
					: specifierNamespaceOf(source)
			const fix =
				keyword === "import"
					? `import * as ${namespace} from "${source}"`
					: `export * as ${namespace} from "${source}"`
			for (const specifier of specifiers) {
				const outer = keyword === "import" ? specifier.local : specifier.exported
				const inner = keyword === "import" ? specifier.imported : specifier.local
				const member = nameOf(inner)
				if (member === "default" || viewNames?.has(member) === true) continue
				if (nameOf(outer) !== member)
					context.report({
						node: specifier,
						message: `Do not rename ${member} as ${nameOf(outer)} on ${keyword}. Read the module as a namespace: ${fix}, then ${namespace}.${member}. See docs/NAMING.md, Namespaces.`,
					})
				else if (keyword === "import" && serviceMembers.has(member))
					context.report({
						node: specifier,
						message: `Do not import ${member} by name: it only says which service it is through its module. Read the module as a namespace: ${fix}, then ${namespace}.${member}. See docs/NAMING.md, Services.`,
					})
			}
		}
		return {
			ImportDeclaration(node) {
				check(
					node,
					node.source.value,
					node.specifiers.filter((specifier) => specifier.type === "ImportSpecifier"),
					"import"
				)
			},
			ExportNamedDeclaration(node) {
				if (node.source !== null) check(node, node.source.value, node.specifiers, "export")
			},
		}
	},
}

export default rule
