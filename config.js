import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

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
	 * from a dependency on `@effect/ui`. Set it when that guess is wrong. In an Effect UI frontend, a view module, one
	 * that exports a view function and makes no component, is imported by name. Listing it in
	 * `frontend.namespaceModules` has no effect: check-program never reads a view module as a namespace.
	 */
	frontend: { namespaceModules: [], ...config.frontend },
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
