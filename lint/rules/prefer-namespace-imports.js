import path from "node:path"
import ts from "../../typescript.js"

/** Names a service module exports, which say nothing once they leave it: `Orders.Service`, never `Service`. */
const serviceMembers = new Set(["Service", "Shape"])

const resolvers = new Map()

/**
 * Whether a specifier names a module of this project: a relative path, a `#` import from a `package.json`, a `paths`
 * alias of the `tsconfig.json` beside `.oxlintrc.json`, or a workspace package, which resolves outside `node_modules`.
 */
function isProjectModuleFor(cwd) {
	const cached = resolvers.get(cwd)
	if (cached !== undefined) return cached
	const config = ts.readConfigFile(path.join(cwd, "tsconfig.json"), (file) => ts.sys.readFile(file))
	const { options } = ts.parseJsonConfigFileContent(config.config ?? {}, ts.sys, cwd)
	const cache = ts.createModuleResolutionCache(cwd, (file) => file, options)
	function isProjectModule(specifier, containingFile) {
		if (specifier.startsWith(".") || specifier.startsWith("#")) return true
		const resolved = ts.resolveModuleName(specifier, containingFile, options, ts.sys, cache).resolvedModule
		if (resolved === undefined) return false
		return !path.resolve(resolved.resolvedFileName).split(path.sep).includes("node_modules")
	}
	resolvers.set(cwd, isProjectModule)
	return isProjectModule
}

/** The namespace a module reads as: its file name, or its folder's for an index, in PascalCase. */
function namespaceOf(specifier) {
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
				"Read another module of the project through a namespace. Renaming a member of it as it comes in (`import { NotFoundError as OrderNotFoundError } from './Order'`) invents a second name for it, and `Service` or `Shape` imported by name loses the module that says which service it is. Packages from node_modules may still be renamed.",
		},
		schema: [],
	},
	create(context) {
		const isProjectModule = isProjectModuleFor(context.cwd)
		function check(node, source, specifiers, keyword) {
			if (typeof source !== "string" || !isProjectModule(source, context.filename)) return
			const namespace = namespaceOf(source)
			const fix =
				keyword === "import"
					? `import * as ${namespace} from "${source}"`
					: `export * as ${namespace} from "${source}"`
			for (const specifier of specifiers) {
				const outer = keyword === "import" ? specifier.local : specifier.exported
				const inner = keyword === "import" ? specifier.imported : specifier.local
				const member = nameOf(inner)
				if (member === "default") continue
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
