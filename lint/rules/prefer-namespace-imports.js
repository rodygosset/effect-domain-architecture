import { namespaceIn, namespaceNamesOf } from "../moduleNames.js"
import { contextEntries, namespaceReexportsAt, packageRootAt, uiModuleAt, viewReexportsAt } from "../project.js"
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

/** The name a specifier imports or exports, which a string literal may spell, as in `export { "a-b" as c }`. */
const nameOf = (node) => (node.type === "Identifier" ? node.name : node.value)

const rule = {
	meta: {
		type: "suggestion",
		docs: {
			description:
				"Read another module of the project through a namespace. Renaming a member of it as it comes in (`import { NotFoundError as OrderNotFoundError } from './Order'`) invents a second name for it, and `Service` or `Shape` imported by name loses the module that says which service it is. Packages from node_modules may still be renamed. A component or view module of an Effect UI frontend, and what a barrel re-exports from one, is imported by name instead, which `view-module-named-imports` checks.",
		},
		schema: [],
	},
	create(context) {
		const isProjectModule = isProjectModuleFor(context.cwd)
		const resolve = resolverFor(context.cwd)
		/** A component or view module of an Effect UI frontend, which is imported by name instead. */
		function isViewModule(source) {
			const target = resolve(source, context.filename)
			return target?.isProjectModule === true && uiModuleAt(target.file) !== undefined
		}
		/**
		 * The names a barrel re-exports from component and view modules, which are imported by name and without an alias
		 * instead.
		 */
		function viewNamesOf(source) {
			const target = resolve(source, context.filename)
			return target?.isProjectModule === true ? viewReexportsAt(target.file, resolve)?.names : undefined
		}
		/** The own and qualified names a namespace of `source` may take, as `namespaceNamesOf` gives them. */
		function namesOf(source) {
			const target = resolve(source, context.filename)
			const file = target?.isProjectModule === true ? target.file : undefined
			return namespaceNamesOf(source, file, file === undefined ? undefined : packageRootAt(file), contextEntries)
		}
		/** Whether `source` is a module of the project read through a namespace, not a module drawn with `h` read by name. */
		const isNamespaceModule = (source) =>
			typeof source === "string" && isProjectModule(source, context.filename) && !isViewModule(source)
		/**
		 * `fix` is how to read the module as a namespace, and `others` the names the file's other imports read as. A
		 * barrel's namespace re-export, as `export * as DeleteDialog from "./component"`, is imported by its name, or
		 * through the module it re-exports when another import of the file reads as that name.
		 */
		function check(node, source, specifiers, keyword, others) {
			if (!isNamespaceModule(source)) return
			const viewNames = viewNamesOf(source)
			const namespace = namespaceIn(namesOf(source), others)
			const fix =
				keyword === "import"
					? `import * as ${namespace} from "${source}"`
					: `export * as ${namespace} from "${source}"`
			const target = resolve(source, context.filename)
			const reexports = target === undefined ? new Map() : namespaceReexportsAt(target.file)
			for (const specifier of specifiers) {
				const outer = keyword === "import" ? specifier.local : specifier.exported
				const inner = keyword === "import" ? specifier.imported : specifier.local
				const member = nameOf(inner)
				if (member === "default" || viewNames?.has(member) === true) continue
				const reexport = reexports.get(member)
				if (
					nameOf(outer) !== member &&
					reexport !== undefined &&
					target !== undefined &&
					reexport.startsWith("./")
				) {
					const path = `${source.replace(/\/index(\.[cm]?[jt]sx?)?$/, "")}/${reexport.slice(2)}`
					const module = resolve(reexport, target.file)
					const file = module?.isProjectModule === true ? module.file : undefined
					const names = namespaceNamesOf(
						path,
						file,
						file === undefined ? undefined : packageRootAt(file),
						contextEntries
					)
					const read = others.includes(member)
						? `Another import of this file reads as ${member}, so read this one through its module, named with its folder: import * as ${names.qualified} from "${path}".`
						: `Import it by its own name: ${keyword} { ${member} } from "${source}".`
					context.report({
						node: specifier,
						message: `Do not rename ${member} as ${nameOf(outer)} on ${keyword}. ${read} See docs/NAMING.md, Namespaces.`,
					})
				} else if (nameOf(outer) !== member)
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
		/**
		 * A namespace takes its module's own name, and its folder's name in front only when another import of the file
		 * reads as the same name: `import * as Client from "./client"`, but `InventoryQueries` beside `QualityQueries`.
		 * `records` are the file's namespace imports, or its `export * as` lines, of project modules, and `locals` the
		 * names its other imports bind.
		 */
		function checkNamespaces(records, locals, keyword) {
			for (const record of records) {
				const others = [
					...records.filter((other) => other !== record).map((other) => other.names.own),
					...locals,
				]
				const expected = namespaceIn(record.names, others)
				if (record.alias === expected) continue
				const fix = `${keyword} * as ${expected} from "${record.source}"`
				const reason =
					expected === record.names.qualified && expected !== record.names.own
						? `Another ${keyword} of this file reads as ${record.names.own}, so this one takes its folder's name too`
						: record.alias === record.names.qualified
							? `No other ${keyword} of this file reads as ${record.names.own}, so the folder's name adds nothing`
							: `A namespace takes its module's name`
				context.report({
					node: record.node,
					message: `${reason}: ${fix}. See docs/NAMING.md, Namespaces.`,
				})
			}
		}
		return {
			Program(program) {
				const imports = program.body.filter((node) => node.type === "ImportDeclaration")
				const records = []
				const locals = []
				// A barrel of component or view modules is imported by name, as view-module-named-imports says, so its namespace
				// isn't checked.
				const isNamespaceRead = (source) => isNamespaceModule(source) && viewNamesOf(source) === undefined
				for (const node of imports)
					for (const specifier of node.specifiers)
						if (specifier.type === "ImportNamespaceSpecifier" && isNamespaceRead(node.source.value))
							records.push({
								node: specifier,
								declaration: node,
								alias: specifier.local.name,
								source: node.source.value,
								names: namesOf(node.source.value),
							})
						else locals.push({ declaration: node, name: specifier.local.name })
				checkNamespaces(
					records,
					locals.map((local) => local.name),
					"import"
				)
				const exported = program.body
					.filter(
						(node) =>
							node.type === "ExportAllDeclaration" &&
							node.exported !== null &&
							node.exported !== undefined &&
							isNamespaceRead(node.source.value)
					)
					.map((node) => ({
						node,
						alias: nameOf(node.exported),
						source: node.source.value,
						names: namesOf(node.source.value),
					}))
				checkNamespaces(exported, [], "export")
				for (const node of imports) {
					const others = [
						...records.map((record) => record.names.own),
						...locals.filter((local) => local.declaration !== node).map((local) => local.name),
					]
					check(
						node,
						node.source.value,
						node.specifiers.filter((specifier) => specifier.type === "ImportSpecifier"),
						"import",
						others
					)
				}
				for (const node of program.body)
					if (node.type === "ExportNamedDeclaration" && node.source !== null && node.source !== undefined)
						check(node, node.source.value, node.specifiers, "export", [])
			},
		}
	},
}

export default rule
