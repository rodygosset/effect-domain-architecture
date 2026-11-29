import path from "node:path"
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
