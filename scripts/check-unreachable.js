/**
 * Fail when a workspace package file is imported by nothing but its own tests.
 * Packages export `./*`, so Knip treats every file in them as an entry and never reports one unused.
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect, Path } from "effect"
import { loadConfig } from "../config.js"
import { globMatcher } from "../lint/glob.js"
import { each, literal } from "../program/syntax.js"
import ts from "../typescript.js"

/** The project's `architecture.config.ts`. */
const layout = await loadConfig()

/**
 * @param {string} filePath
 * @returns {string}
 */
const normalize = (filePath) => filePath.replaceAll("\\", "/")
const repoRoot = `${normalize(process.cwd())}/`
/**
 * @param {string} filePath
 * @returns {string}
 */
const relative = (filePath) => normalize(filePath).replace(repoRoot, "")

/**
 * @param {string} filePath
 * @returns {boolean}
 */
const isPackageFile = (filePath) =>
	globMatcher([...layout.packageRoots.map((root) => `${root}/**`), ...layout.generated.map((glob) => `!${glob}`)])(
		relative(filePath)
	)

/** Tests, declarations, and command-line entry points, which nothing imports. */
const isEntry = globMatcher(["**/*.test.{ts,tsx}", "**/*.d.ts", ...layout.cliFolders.map((folder) => `${folder}/**`)])

const program = Effect.gen(function* () {
	const path = yield* Path.Path
	const { fileNames, options } = ts.readConfig("tsconfig.json")
	const compiled = ts.createProgram(fileNames, options)
	const resolve = ts.moduleResolver(options)
	const sources = compiled.getSourceFileNames().filter((filePath) => !normalize(filePath).includes("node_modules"))

	/** The specifiers a file loads: its imports and re-exports, type-only ones too, and its `import()` calls. */
	function specifiersIn(filePath) {
		const specifiers = []
		each(compiled.getSourceFile(filePath), (node) => {
			if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
				specifiers.push(literal(node.moduleSpecifier))
			else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
				specifiers.push(literal(node.arguments[0]))
		})
		return specifiers.filter((specifier) => specifier !== undefined)
	}

	const imported = new Set()
	for (const filePath of sources) {
		if (/\.test\.tsx?$/.test(filePath)) continue
		for (const specifier of specifiersIn(filePath)) {
			const target = resolve(specifier, filePath)
			if (target === undefined) continue
			const targetPath = path.resolve(target.resolvedFileName)
			if (targetPath !== filePath) imported.add(targetPath)
		}
	}

	const unreachable = sources.filter(
		(filePath) => isPackageFile(filePath) && !isEntry(relative(filePath)) && !imported.has(filePath)
	)

	if (unreachable.length > 0) {
		for (const filePath of unreachable) {
			yield* Effect.logError(`Unreachable: ${path.relative(process.cwd(), filePath)}`)
		}
		return yield* Effect.fail(`Package files imported only by tests or by nothing (${unreachable.length})`)
	}
	yield* Effect.log(`Every package file is imported by runtime code.`)
})

// oxlint-disable-next-line effecttsgo/strict-effect-provide -- CLI composition root provides the platform services once before execution.
NodeRuntime.runMain(program.pipe(Effect.provide(NodeServices.layer)))
