import fs from "node:fs"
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
	const configPath = path.join(cwd, "tsconfig.json")
	const resolveModule = ts.moduleResolver(fs.existsSync(configPath) ? ts.readConfig(configPath).options : {})
	function resolve(specifier, containingFile) {
		const resolved = resolveModule(specifier, containingFile)
		if (resolved === undefined) return undefined
		const file = path.resolve(resolved.resolvedFileName)
		return { file, isProjectModule: !file.split(path.sep).includes("node_modules") }
	}
	resolvers.set(cwd, resolve)
	return resolve
}
