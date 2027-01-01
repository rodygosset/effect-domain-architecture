import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { appLayoutDefaults, isSlicesLayout, sliceLayoutDefaults } from "./lint/appLayout.js"

/** The file each project keeps at its root. It reads the contexts and the glossary from `domain-model.json`. */
export const configFile = "architecture.config.ts"

/**
 * The config with each key a project may leave out filled in. A backend-only project leaves out `frontend`, and a
 * project with one source folder needs only `sourceRoots`.
 */
export const withDefaults = (config) => ({
	contexts: [],
	entryFiles: ["index.ts"],
	packageRoots: [],
	sourceRoots: ["src"],
	sharedLibraries: [],
	generated: [],
	vendored: [],
	cliFolders: [],
	runtimeModules: ["node:*", "bun:*"],
	predicatePrefixes: ["is", "has", "can", "should"],
	keepFunctions: ["^[A-Z]"],
	glossary: [],
	...config,
	/**
	 * `frontend.framework` names the UI framework, such as `"effect-ui"`. Leave it out and the lint plugin finds Effect UI
	 * from a dependency on `@effect/ui`. Set it when that guess is wrong, and when the app reads Effect UI from `effect/ui`.
	 *
	 * In an Effect UI frontend, a module drawn with `h`, one that makes a component or exports a view function, is
	 * imported by name. Listing it in `frontend.namespaceModules` has no effect: check-program never reads it as a
	 * namespace. In the app `frontend.app` names, every other camelCase module below its root is a namespace without
	 * being listed.
	 *
	 * `frontend.rootFiles`, `frontend.rootFolders` and `frontend.features` list what the root of an Effect UI app holds:
	 * its root files, as globs, its folders of each kind, and one folder per feature or context, such as `"inventory"`.
	 * `frontend.featuresFolder`, such as `"features"`, names a root folder whose every folder is a feature instead.
	 * `frontend.featuresShareComponents: true` lets a feature import the components of another one.
	 * `frontend.slices` lays the app out in slices, and `features` isn't read. It lists the slices, such as
	 * `["parts", "work-orders"]`, so `check-naming` refuses any other folder, or is `true` to take every other folder of
	 * the root as one. `frontend.pureFolders`, such as `["texts"]`, lists the root folders that import `domain/` and each
	 * other only.
	 * docs/NAMING.md, Lay out an Effect UI app, says what goes where.
	 *
	 * `frontend.partModules`, as globs, lists the modules drawn with `h` that hold the parts of one control, such as
	 * `"src/components/*Parts.ts"`. Callers read those through a namespace, as `DialogParts.Title`.
	 */
	frontend: {
		namespaceModules: [],
		partModules: [],
		...appLayoutDefaults,
		...(isSlicesLayout(config.frontend) ? sliceLayoutDefaults : {}),
		...config.frontend,
	},
	naming: {
		exempt: ["**/*.d.ts"],
		frameworkFiles: [],
		outsideWords: [],
		wireNames: [],
		orphanTests: [],
		...config.naming,
	},
	docs: { pathRoots: ["src", "docs", "scripts"], shortRoots: {}, ...config.docs },
	effect: { packages: {}, ...config.effect },
	program: { extensions: [], ...config.program },
})

/**
 * The default export of `architecture.config.ts` in `root` with its defaults filled in. An empty config when the
 * project has none. Node and Bun both strip the types, so the file may use TypeScript syntax that erases.
 *
 * @param {string} root
 */
export async function loadConfig(root = process.cwd()) {
	const file = path.join(root, configFile)
	if (!fs.existsSync(file)) return withDefaults({})
	return withDefaults((await import(pathToFileURL(file).href)).default)
}
