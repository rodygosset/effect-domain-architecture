import path from "node:path"
import ts from "../typescript.js"

const resolvers = new Map()

/**
 * Resolves a specifier to the absolute path of the file it names, with the `paths` of the `tsconfig.json` beside
 * `.oxlintrc.json`. `isProjectModule` is false for a file inside `node_modules`.
 */
export function resolverFor(cwd) {
	const cached = resolvers.get(cwd)
	if (cached !== undefined) return cached
	const config = ts.readConfigFile(path.join(cwd, "tsconfig.json"), (file) => ts.sys.readFile(file))
	const { options } = ts.parseJsonConfigFileContent(config.config ?? {}, ts.sys, cwd)
	const cache = ts.createModuleResolutionCache(cwd, (file) => file, options)
	function resolve(specifier, containingFile) {
		const resolved = ts.resolveModuleName(specifier, containingFile, options, ts.sys, cache).resolvedModule
		if (resolved === undefined) return undefined
		const file = path.resolve(resolved.resolvedFileName)
		return { file, isProjectModule: !file.split(path.sep).includes("node_modules") }
	}
	resolvers.set(cwd, resolve)
	return resolve
}
