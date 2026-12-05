/**
 * The names a module reads as. A module's name is its file's name in PascalCase, as `PartCsv` for `inventory/partCsv.ts`.
 * A `component.ts` reads as its folder's name, as `StockNameDialog` for `stockNameDialog/component.ts`, and so does an
 * `index.ts`.
 * Its qualified name puts its folder's name first, as `InventoryQueries` for `inventory/queries.ts`. A namespace import
 * takes the module's own name, and the qualified one only when another import of the same file reads as that name.
 * docs/NAMING.md, Files, states these rules.
 */
import fs from "node:fs"
import path from "node:path"
import { wordsOf } from "./effectUi.js"

/** JavaScript globals a namespace must not hide, so `api/error.ts` reads as `ApiError`. */
export const globalNames = new Set([
	"Array",
	"BigInt",
	"Boolean",
	"Date",
	"Error",
	"Function",
	"Intl",
	"JSON",
	"Map",
	"Math",
	"Number",
	"Object",
	"Promise",
	"Proxy",
	"Record",
	"Reflect",
	"RegExp",
	"Set",
	"String",
	"Symbol",
	"URL",
	"WeakMap",
	"WeakSet",
])

const pascal = (words) => words.map((word) => `${word[0].toUpperCase()}${word.slice(1)}`).join("")

/** A file's name without its extension, as `partCsv` for `partCsv.ts` and `entry.server` for `entry.server.ts`. */
const baseOf = (file) => path.basename(file).replace(/\.[cm]?[jt]sx?$/, "")

/**
 * Whether a file is a folder's component module, `component.ts`: the module that makes the component its folder names.
 */
export const isComponentModule = (file) => baseOf(file) === "component"

/** The name a module takes from its path: its file's, or its folder's for an `index.ts` or a `component.ts`. */
const ownNameOf = (file) =>
	baseOf(file) === "index" || isComponentModule(file) ? path.basename(path.dirname(file)) : baseOf(file)

/**
 * The folder a module's name sits in: the file's folder, or the folder above for a `component.ts`, whose own folder is
 * its name. A file named exactly like its folder, which check-naming asks to rename, reads the same way meanwhile.
 */
const ownFolderOf = (file) =>
	isComponentModule(file) || path.basename(path.dirname(file)) === baseOf(file)
		? path.dirname(path.dirname(file))
		: path.dirname(file)

/**
 * The module a file belongs to, as `partSheet` for `partSheet.ts`, `partSheet.test.ts` and `partSheet.scene.test.ts`:
 * its name up to the first dot.
 */
export const moduleStemOf = (file) => path.basename(file).split(".")[0] ?? ""

/** Whether the words `words` start with all of `prefix`, compared as whole words. */
export const startsWithWords = (words, prefix) =>
	prefix.length > 0 && prefix.length <= words.length && prefix.every((word, index) => words[index] === word)

/**
 * Whether a file is a module of functions or values that callers read through a namespace named for the file: camelCase,
 * and neither an `index.ts` nor a test. A PascalCase file is named for its one class, schema, service or component,
 * which the code reads by that name, so its folder never joins it.
 */
const isCamelCaseModule = (file) =>
	/^[a-z]/.test(baseOf(file)) && baseOf(file) !== "index" && !/\.test$/.test(baseOf(file))

/**
 * A file's name in PascalCase, or its folder's for an `index.ts` or a `component.ts`: `PartCsv` for
 * `inventory/partCsv.ts`, `TeamSheet` for `teamSheet/component.ts`.
 */
export const fileNameOf = (file) => pascal(wordsOf(ownNameOf(file)))

/**
 * The module's name with its folder's name first, as `InventoryQueries` for `inventory/queries.ts`. A `component.ts`
 * reads as its folder, so it takes the folder above: `catalog/deleteDialog/component.ts` is `CatalogDeleteDialog`. The
 * name stays the file's own when it already starts with that folder's words, when the file
 * is PascalCase or an `index.ts`, or when that folder is `root`, the source folder of its package.
 *
 * @param {string} file
 * @param {string | undefined} root
 */
export function qualifiedNameOf(file, root) {
	const name = fileNameOf(file)
	if (!isCamelCaseModule(file) || root === undefined) return name
	const folder = ownFolderOf(file)
	if (
		path.relative(path.resolve(root), path.resolve(folder)).startsWith("..") ||
		path.resolve(folder) === path.resolve(root)
	)
		return name
	const folderWords = wordsOf(path.basename(folder))
	const words = wordsOf(ownNameOf(file))
	return startsWithWords(words, folderWords) ? name : pascal([...folderWords, ...words])
}

/**
 * Each name a module may read as: its own name, `fileNameOf`, then its qualified name, `qualifiedNameOf`. Its exports
 * repeat neither.
 */
export const moduleNamesOf = (file, root) => [...new Set([fileNameOf(file), qualifiedNameOf(file, root)])]

const isIndex = (file) => baseOf(file) === "index"

/** The parts of a specifier that name folders and files, as `catalog` and `deleteDialog` in `#app/catalog/deleteDialog`. */
const segmentsOf = (specifier) =>
	specifier
		.split("/")
		.filter((part) => part !== "" && part !== "." && part !== "..")
		.map((part) => part.replace(/\.[cm]?[jt]sx?$/, "").replace(/^[#@]/, ""))
		.filter((part) => part !== "index" && part !== "")

/**
 * The context entries in a folder of their own, as `inventory/contract/index.ts` for the entry file
 * `contract/index.ts`, mapped from their absolute path to their context's name in PascalCase, as `Inventory`. `contexts`
 * and `entryFiles` come from `architecture.config.ts`, relative to `root`.
 *
 * @param {string} root
 * @param {ReadonlyArray<string>} contexts
 * @param {ReadonlyArray<string>} entryFiles
 */
export const contextEntriesOf = (root, contexts, entryFiles) =>
	new Map(
		contexts.flatMap((context) =>
			entryFiles
				.filter((entry) => entry.includes("/"))
				.map((entry) => [path.resolve(root, context, entry), pascal(wordsOf(path.basename(context)))])
		)
	)

/**
 * The name an adapter reads as: its technology folder's name, then its own, as `PostgresOrderStore` for
 * `infrastructure/Postgres/OrderStore.ts` beside the port `application/OrderStore.ts`. An adapter shares its port's
 * name on purpose, so its folder always joins it. `undefined` for any other file.
 *
 * @param {string} file
 */
function adapterNameOf(file) {
	const match = /^(.*)\/infrastructure\/([^/]+)\/([A-Z][^/.]*)\.[cm]?[jt]sx?$/.exec(file.replaceAll("\\", "/"))
	if (match === null) return undefined
	const [, context = "", technology = "", name = ""] = match
	const isPort = ["ts", "tsx"].some((extension) => fs.existsSync(`${context}/application/${name}.${extension}`))
	return isPort ? pascal([...wordsOf(technology), ...wordsOf(name)]) : undefined
}

/**
 * The two names a namespace import of a project module may take: `own`, the module's own name, and `qualified`, the
 * same with its parent folder's name in front. `file` is the module the specifier resolves to, or `undefined`, and
 * `root` the source folder of its package. A module's own name is its file's name in PascalCase, or its folder's for a
 * `component.ts` or an `index.ts`. The entry of a package, an `index.ts` at its source folder, reads as the specifier
 * names it: `@acme/ordering` is `Ordering`.
 *
 * A context's entry in a folder of its own, as `inventory/contract/index.ts`, reads as its context's name: `Inventory`.
 * `contextEntries` maps each such entry, by absolute path, to that name, as `contextEntriesOf` builds it.
 *
 * @param {string} specifier
 * @param {string | undefined} file
 * @param {string | undefined} root
 * @param {ReadonlyMap<string, string>} [contextEntries]
 */
export function namespaceNamesOf(specifier, file, root, contextEntries = new Map()) {
	const context = file === undefined ? undefined : contextEntries.get(path.resolve(file))
	if (context !== undefined) return { own: context, qualified: context }
	const adapter = file === undefined ? undefined : adapterNameOf(file)
	if (adapter !== undefined) return { own: adapter, qualified: adapter }
	if (file !== undefined && !isIndex(file)) return { own: fileNameOf(file), qualified: qualifiedNameOf(file, root) }
	const folder = file === undefined ? undefined : path.dirname(file)
	const isPackageEntry =
		folder === undefined || root === undefined || path.relative(path.resolve(root), path.resolve(folder)) === ""
	const segments = segmentsOf(specifier)
	if (isPackageEntry) {
		const own = pascal(wordsOf(segments.at(-1) ?? "module"))
		const parent = segments.at(-2)
		const parentWords = parent === undefined ? [] : wordsOf(parent)
		const qualified =
			startsWithWords(wordsOf(own), parentWords) || parent === undefined
				? own
				: pascal([...parentWords, ...wordsOf(own)])
		return { own, qualified }
	}
	const own = fileNameOf(file)
	const above = path.dirname(folder)
	if (
		path.relative(path.resolve(root), path.resolve(above)).startsWith("..") ||
		path.resolve(above) === path.resolve(root)
	)
		return { own, qualified: own }
	const parentWords = wordsOf(path.basename(above))
	return {
		own,
		qualified: startsWithWords(wordsOf(own), parentWords) ? own : pascal([...parentWords, ...wordsOf(own)]),
	}
}

/**
 * The one name a namespace import or `export * as` takes in a file: its module's own name, or its qualified name when
 * another import of the file reads as that own name, or that name is a JavaScript global, as `Error`. `others` holds the own names of the file's other namespace imports
 * of project modules and the local names of its other imports.
 *
 * @param {{ own: string, qualified: string }} names
 * @param {ReadonlyArray<string>} others
 */
export const namespaceIn = (names, others) =>
	others.includes(names.own) || globalNames.has(names.own) ? names.qualified : names.own
