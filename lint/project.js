import fs from "node:fs"
import path from "node:path"
import { loadConfig } from "../config.js"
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

/** The `package.json` in `folder` or the nearest folder above it, up to the project root. */
function nearestPackage(root, folder) {
	for (let directory = path.resolve(root, folder); ; directory = path.dirname(directory)) {
		const file = path.join(directory, "package.json")
		if (fs.existsSync(file)) return file
		if (directory === root || directory === path.dirname(directory)) return undefined
	}
}

/** Whether a `package.json` lists `name` among its dependencies of any kind. */
function dependsOn(file, name) {
	// oxlint-disable-next-line eslint/no-restricted-properties -- A package.json, read once when the plugin loads.
	const manifest = JSON.parse(fs.readFileSync(file, "utf8"))
	return ["dependencies", "devDependencies", "peerDependencies"].some(
		(field) => manifest[field]?.[name] !== undefined
	)
}

/**
 * Whether the project's frontend is built with Effect UI. `frontend.framework` in `architecture.config.ts` decides when
 * it is set: `"effect-ui"` for yes, any other value for no. Otherwise it is yes when the project's root `package.json`,
 * or the nearest `package.json` above `frontend.app`, `frontend.root` or `frontend.pages`, depends on `@effect/ui`.
 */
function isEffectUi(root) {
	if (project.frontend.framework !== undefined) return project.frontend.framework === "effect-ui"
	const folders = [".", project.frontend.app, project.frontend.root, project.frontend.pages].filter(
		(folder) => folder !== undefined
	)
	return folders
		.map((folder) => nearestPackage(root, folder))
		.some((file) => file !== undefined && dependsOn(file, "@effect/ui"))
}

/** Read once with the config, so rules that apply only to an Effect UI frontend switch themselves off elsewhere. */
export const isEffectUiFrontend = isEffectUi(process.cwd())
