/**
 * The names a module reads as. A module's name is its file's name in PascalCase, as `PartCsv` for `inventory/partCsv.ts`.
 * A `component.ts` reads as its folder's name, as `StockNameDialog` for `stockNameDialog/component.ts`, and so does an
 * `index.ts`.
 * Its qualified name puts its folder's name first, as `InventoryQueries` for `inventory/queries.ts`. A namespace takes
 * the qualified name when another module of the same package has the same file name, because the file name alone
 * would then name two modules. docs/NAMING.md, Files, states these rules.
 */
import path from "node:path"
import { wordsOf } from "./effectUi.js"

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
 * Whether another module of the package has `file`'s name in another folder, so the file name alone names two
 * modules. A `component.ts` counts with its folder's name, so `catalog/deleteDialog/component.ts` and
 * `inventory/deleteDialog/component.ts` share `deleteDialog`. `packageFiles` lists the package's files. Tests and
 * declaration files don't count.
 *
 * @param {string} file
 * @param {ReadonlyArray<string>} packageFiles
 */
export function isNameShared(file, packageFiles) {
	const nameOf = (each) => (isComponentModule(each) ? ownNameOf(each) : baseOf(each))
	const name = nameOf(file)
	const folder = path.resolve(ownFolderOf(file))
	return packageFiles.some(
		(other) =>
			!/\.(test|d)\.[cm]?[jt]sx?$/.test(other) &&
			/\.[cm]?[jt]sx?$/.test(other) &&
			nameOf(other) === name &&
			path.resolve(ownFolderOf(other)) !== folder
	)
}

/**
 * The namespace a module reads as: its qualified name when its file name is shared in the package, and its file's name
 * otherwise. `packageFiles` and `root` locate it in its package, as for `isNameShared` and `qualifiedNameOf`.
 */
export const namespaceOf = (file, root, packageFiles) =>
	isNameShared(file, packageFiles) ? qualifiedNameOf(file, root) : fileNameOf(file)

/**
 * Each name a module may read as: the preferred one, as `namespaceOf` gives it, then the other of its file's name and
 * its qualified name.
 */
export const moduleNamesOf = (file, root, packageFiles) => [
	...new Set([namespaceOf(file, root, packageFiles), fileNameOf(file), qualifiedNameOf(file, root)]),
]
