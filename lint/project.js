import fs from "node:fs"
import path from "node:path"
import ts from "../typescript.js"
import { loadConfig } from "../config.js"
import { isEffectUiProject, moduleNameOf, uiModuleOf } from "./effectUi.js"
import { globMatcher, rootOf } from "./glob.js"
import { contextEntriesOf, moduleNamesOf } from "./moduleNames.js"

/** The project's `architecture.config.ts`, read once when oxlint loads the plugin. Rule options win over it. */
export const project = await loadConfig()

const vendored = globMatcher(project.vendored ?? [])

/** Code the project doesn't own, such as generated files and registry components. No rule of this plugin reads it. */
export const isVendored = (file) => vendored(file)

/** Whether a file, by its path from the project root, holds the parts of one control, which callers read as a namespace. */
const isPartModule = globMatcher(project.frontend.partModules)

/** The files other code imports a context, the shared kernel, a page or a folder of the frontend app through. */
export const entryGlobs = () => [
	...[...(project.contexts ?? []), ...(project.sharedKernel === undefined ? [] : [project.sharedKernel])].flatMap(
		(folder) => (project.entryFiles ?? ["index.ts"]).map((entry) => `${folder}/${entry}`)
	),
	...(project.frontend?.pages === undefined ? [] : [`${project.frontend.pages}/*/index.{ts,tsx}`]),
	...(project.frontend?.app === undefined ? [] : [`${project.frontend.app}/**/index.{ts,tsx}`]),
]

/** Folders whose PascalCase subfolders are slices. */
export const sliceRoots = () => (project.frontend?.root === undefined ? [] : [project.frontend.root])

/** Read once with the config, so rules that apply only to an Effect UI frontend switch themselves off elsewhere. */
export const isEffectUiFrontend = isEffectUiProject(process.cwd(), project.frontend)

/** The folders of the frontend: `frontend.app`, `frontend.root` and `frontend.pages`, those the config sets. */
const frontendFolders = [project.frontend.app, project.frontend.root, project.frontend.pages].filter(
	(folder) => folder !== undefined
)

/** Whether a file, by its path from the project root, is in the frontend. All are when the config sets no folder. */
const isFrontendFile = (file) =>
	frontendFolders.length === 0 ||
	frontendFolders.some((folder) => folder === "." || file.startsWith(`${folder.replace(/\/$/, "")}/`))

/** A file's path from the project root, with `/` between folders. */
const relativePath = (file) => path.relative(process.cwd(), file).replaceAll("\\", "/")

/** Whether a file, by its path from the project root, is the frontend's own: in a frontend folder and not a package. */
const isOwnFrontendFile = (relative) =>
	!relative.startsWith("..") && !relative.split("/").includes("node_modules") && isFrontendFile(relative)

/**
 * The absolute path of the source folder of `sourceRoots` that holds `file`, an absolute path, or `undefined` for a file
 * outside every source folder.
 */
export function packageRootAt(file) {
	const folder = rootOf(project.sourceRoots, relativePath(file))
	return folder === undefined ? undefined : path.resolve(folder)
}

/** The context entries in a folder of their own, as `inventory/contract/index.ts`, mapped to their context's name. */
export const contextEntries = contextEntriesOf(process.cwd(), project.contexts ?? [], project.entryFiles ?? [])

/**
 * The names a module may read as: its own name, then its folder's and its own. See `moduleNamesOf` in
 * `moduleNames.js`.
 */
export const moduleNamesAt = (file) => moduleNamesOf(file, packageRootAt(file))

/**
 * The modules a barrel at `file`, an absolute path, re-exports as namespaces, by the name it gives each: `DeleteDialog`
 * to `./component` for `export * as DeleteDialog from "./component"`. Empty for a file that can't be read.
 */
export function namespaceReexportsAt(file) {
	let text
	try {
		text = fs.readFileSync(file, "utf8")
	} catch {
		return new Map()
	}
	const source = ts.parse(file, text)
	const reexports = new Map()
	for (const statement of source.statements)
		if (
			ts.isExportDeclaration(statement) &&
			statement.exportClause !== undefined &&
			ts.isNamespaceExport(statement.exportClause) &&
			statement.moduleSpecifier !== undefined &&
			ts.isStringLiteral(statement.moduleSpecifier)
		)
			reexports.set(statement.exportClause.name.text, statement.moduleSpecifier.text)
	return reexports
}

/**
 * The module drawn with `h` at `file`, an absolute path, or `undefined`: a component module or a view module. Only an
 * Effect UI frontend has them, and only its own files: see `uiModuleOf` in `effectUi.js`. `text` is the file's content
 * when the caller already has it. `name` is the module's own name, and `names` every name its exports may carry, as
 * `moduleNamesAt` gives them. Callers import its exports by name.
 */
export function uiModuleAt(file, text) {
	const relative = relativePath(file)
	if (!isEffectUiFrontend || !isOwnFrontendFile(relative) || isPartModule(relative)) return undefined
	const module = uiModuleOf(file, text)
	if (module === undefined) return undefined
	// A component.ts, as an older layout named the module that makes the component its folder names, reads as that
	// folder: the name check-naming asks the file to take.
	const names =
		path.basename(file).replace(/\.[cm]?tsx?$/, "") === "component"
			? [moduleNameOf(path.dirname(file))]
			: moduleNamesAt(file)
	return { ...module, name: names[0], names }
}

/** The view module at `file`, an absolute path, or `undefined`: a module `uiModuleAt` reads as a view module. */
export function viewModuleAt(file, text) {
	const module = uiModuleAt(file, text)
	return module?.kind === "view" ? module : undefined
}

const barrels = new Map()

/**
 * What a barrel at `file`, an absolute path, re-exports from component and view modules, as `uiModuleAt` reads them:
 * `modules`, the specifiers of the modules it re-exports, and `names`, each name it re-exports from one, mapped to that
 * module's name. It follows
 * `export *` and named re-exports, through other barrels too. `resolve` is `resolverFor(cwd)` of `resolve.js`.
 * Returns `undefined` for a component or view module, a module outside the frontend, or a module that re-exports none.
 *
 * A barrel re-exported as a namespace, as `export * as Views from "../view"`, adds nothing: its view functions are read
 * as `Views.Card`, and no rule follows them there.
 */
export function viewReexportsAt(file, resolve) {
	return walkBarrel(file, resolve, []).result
}

/**
 * `result` is what `viewReexportsAt` returns. `cutAt` holds the barrels in `stack`, those being walked, that a cycle
 * led back to. The result leaves out their names, so it is cached only when no barrel but `file` itself is in it.
 */
function walkBarrel(file, resolve, stack) {
	if (!isEffectUiFrontend) return { result: undefined, cutAt: new Set() }
	if (stack.includes(file)) return { result: undefined, cutAt: new Set([file]) }
	if (barrels.has(file)) return { result: barrels.get(file), cutAt: new Set() }
	const { result, cutAt } = collectViewReexports(file, resolve, [...stack, file])
	cutAt.delete(file)
	if (cutAt.size === 0) barrels.set(file, result)
	return { result, cutAt }
}

function collectViewReexports(file, resolve, stack) {
	const cutAt = new Set()
	const none = { result: undefined, cutAt }
	if (!isOwnFrontendFile(relativePath(file)) || uiModuleAt(file) !== undefined) return none
	let text
	try {
		text = fs.readFileSync(file, "utf8")
	} catch {
		return none
	}
	const source = ts.parse(file, text)
	const modules = []
	const names = new Map()
	for (const statement of source.statements) {
		if (!ts.isExportDeclaration(statement) || statement.moduleSpecifier === undefined) continue
		if (!ts.isStringLiteral(statement.moduleSpecifier)) continue
		const specifier = statement.moduleSpecifier.text
		const target = resolve(specifier, file)
		if (target?.isProjectModule !== true) continue
		const uiModule = uiModuleAt(target.file)
		const clause = statement.exportClause
		// `export * as Home from "./home"` of another barrel re-exports a namespace, not view functions.
		if (uiModule === undefined && clause !== undefined && ts.isNamespaceExport(clause)) continue
		let inner
		if (uiModule === undefined) {
			const walked = walkBarrel(target.file, resolve, stack)
			for (const barrel of walked.cutAt) cutAt.add(barrel)
			inner = walked.result
		}
		if (uiModule === undefined && inner === undefined) continue
		modules.push(...(uiModule === undefined ? inner.modules : [specifier]))
		/** The view module each name of the target comes from. */
		const from =
			uiModule === undefined ? inner.names : new Map(uiModule.exports.map((entry) => [entry.name, uiModule.name]))
		if (clause === undefined) for (const [name, module] of from) names.set(name, module)
		else if (ts.isNamedExports(clause))
			for (const element of clause.elements) {
				const module = from.get((element.propertyName ?? element.name).text)
				if (module !== undefined) names.set(element.name.text, module)
			}
	}
	return { result: modules.length === 0 ? undefined : { modules, names }, cutAt }
}
