import fs from "node:fs"
import path from "node:path"
import ts from "../typescript.js"
import { loadConfig } from "../config.js"
import { isEffectUiProject, viewModuleOf } from "./effectUi.js"
import { globMatcher } from "./glob.js"

/** The project's `architecture.config.ts`, read once when oxlint loads the plugin. Rule options win over it. */
export const project = await loadConfig()

const vendored = globMatcher(project.vendored ?? [])

/** Code the project doesn't own, such as generated files and registry components. No rule of this plugin reads it. */
export const isVendored = (file) => vendored(file)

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

/**
 * The view module at `file`, an absolute path, or `undefined`. Only an Effect UI frontend has view modules, and only
 * its own files: see `viewModuleOf` in `effectUi.js`. `text` is the file's content when the caller already has it.
 */
export function viewModuleAt(file, text) {
	if (!isEffectUiFrontend) return undefined
	const relative = path.relative(process.cwd(), file).replaceAll("\\", "/")
	if (relative.startsWith("..") || relative.split("/").includes("node_modules") || !isFrontendFile(relative))
		return undefined
	return viewModuleOf(file, text)
}

const barrels = new Map()

/**
 * What a barrel at `file`, an absolute path, re-exports from view modules: `modules`, the specifiers of the view
 * modules it re-exports, and `names`, each name it re-exports from one, mapped to that view module's name. It follows
 * `export *` and named re-exports, through other barrels too. `resolve` is `resolverFor(cwd)` of `resolve.js`.
 * Returns `undefined` for a view module, or a module that re-exports none.
 */
export function viewReexportsAt(file, resolve, seen = new Set()) {
	if (!isEffectUiFrontend || seen.has(file)) return undefined
	if (barrels.has(file)) return barrels.get(file)
	const result = collectViewReexports(file, resolve, new Set([...seen, file]))
	barrels.set(file, result)
	return result
}

function collectViewReexports(file, resolve, seen) {
	if (viewModuleAt(file) !== undefined) return undefined
	let text
	try {
		text = fs.readFileSync(file, "utf8")
	} catch {
		return undefined
	}
	const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS)
	const modules = []
	const names = new Map()
	for (const statement of source.statements) {
		if (!ts.isExportDeclaration(statement) || statement.moduleSpecifier === undefined) continue
		if (!ts.isStringLiteral(statement.moduleSpecifier)) continue
		const specifier = statement.moduleSpecifier.text
		const target = resolve(specifier, file)
		if (target?.isProjectModule !== true) continue
		const viewModule = viewModuleAt(target.file)
		const clause = statement.exportClause
		// `export * as Home from "./home"` of another barrel re-exports a namespace, not view functions.
		if (viewModule === undefined && clause !== undefined && ts.isNamespaceExport(clause)) continue
		const inner = viewModule === undefined ? viewReexportsAt(target.file, resolve, seen) : undefined
		if (viewModule === undefined && inner === undefined) continue
		modules.push(...(viewModule === undefined ? inner.modules : [specifier]))
		/** The view module each name of the target comes from. */
		const from =
			viewModule === undefined
				? inner.names
				: new Map(viewModule.exports.map((entry) => [entry.name, viewModule.name]))
		if (clause === undefined) for (const [name, module] of from) names.set(name, module)
		else if (ts.isNamedExports(clause))
			for (const element of clause.elements) {
				const module = from.get((element.propertyName ?? element.name).text)
				if (module !== undefined) names.set(element.name.text, module)
			}
	}
	return modules.length === 0 ? undefined : { modules, names }
}
