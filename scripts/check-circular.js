/**
 * Fail when runtime modules form an import cycle.
 * Only static imports and re-exports count: a dynamic `import()` loads after its importer has
 * evaluated, so it cannot create an evaluation-order cycle.
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect, Path } from "effect"
import { loadConfig } from "../config.js"
import { globMatcher } from "../lint/glob.js"
import ts from "../typescript.js"

/** The project's `architecture.config.ts`. */
const layout = await loadConfig()

const isOwnedFile = globMatcher(layout.sourceRoots.map((root) => `${root}/**`))

const repoRoot = `${process.cwd().replaceAll("\\", "/")}/`

/**
 * @param {string} filePath
 * @returns {boolean}
 */
function isRuntimeFile(filePath) {
	const normalized = filePath.replaceAll("\\", "/")
	return normalized.startsWith(repoRoot) && isOwnedFile(normalized.slice(repoRoot.length))
}

/**
 * @param {string} filePath
 * @returns {boolean}
 */
function isSkippableTarget(filePath) {
	const normalized = filePath.replaceAll("\\", "/")
	return normalized.includes("node_modules") || normalized.endsWith(".d.ts") || !isRuntimeFile(normalized)
}

const program = Effect.gen(function* () {
	const path = yield* Path.Path
	const { fileNames, options } = ts.readConfig("tsconfig.json")
	const compiled = ts.createProgram(fileNames, options)
	const resolve = ts.moduleResolver(options)
	const files = compiled.getSourceFileNames().filter(isRuntimeFile)

	const graph = new Map()
	for (const filePath of files) {
		const targets = new Set()
		for (const statement of compiled.getSourceFile(filePath).statements) {
			const isImport = ts.isImportDeclaration(statement)
			if (!isImport && !ts.isExportDeclaration(statement)) continue
			const isTypeOnly = isImport
				? statement.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword
				: statement.isTypeOnly
			if (isTypeOnly || statement.moduleSpecifier === undefined || !ts.isStringLiteral(statement.moduleSpecifier))
				continue
			const target = resolve(statement.moduleSpecifier.text, filePath)
			if (target === undefined) continue
			const targetPath = path.resolve(target.resolvedFileName)
			if (targetPath === filePath || isSkippableTarget(targetPath)) continue
			targets.add(targetPath)
		}
		graph.set(filePath, targets)
	}

	/** @type {Array<Array<string>>} */
	const cycles = []
	const visited = new Set()
	/** @type {Array<string>} */
	const stack = []
	const onStack = new Set()

	/** @param {string} node */
	function visit(node) {
		visited.add(node)
		stack.push(node)
		onStack.add(node)
		for (const next of graph.get(node) ?? []) {
			if (!visited.has(next)) {
				visit(next)
			} else if (onStack.has(next)) {
				cycles.push([...stack.slice(stack.indexOf(next)), next])
			}
		}
		stack.pop()
		onStack.delete(node)
	}

	for (const node of graph.keys()) {
		if (!visited.has(node)) visit(node)
	}

	const pretty = (filePath) => path.relative(process.cwd(), filePath)
	if (cycles.length > 0) {
		for (const cycle of cycles.slice(0, 20)) {
			yield* Effect.logError(`Circular dependency: ${cycle.map(pretty).join(" -> ")}`)
		}
		return yield* Effect.fail(`Circular dependencies found (${cycles.length})`)
	}
	yield* Effect.log(`No circular dependencies in ${graph.size} runtime modules.`)
})

// oxlint-disable-next-line effecttsgo/strict-effect-provide -- CLI composition root provides the platform services once before execution.
NodeRuntime.runMain(program.pipe(Effect.provide(NodeServices.layer)))
