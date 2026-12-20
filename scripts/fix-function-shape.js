/**
 * Rewrites function shapes to follow the Function shape rules in docs/GUIDELINES.md. Run `effect-domain
 * fix-function-shape`.
 */
import fs from "node:fs"
import { Effect, Result } from "effect"
import { NodeRuntime } from "@effect/platform-node"
import { loadConfig } from "../config.js"
import { globMatcher, scanGlob } from "../lint/glob.js"
import { each } from "../program/syntax.js"
import ts from "../typescript.js"

/** The project's `architecture.config.ts`. */
const layout = await loadConfig()

/** Names that stay `function` declarations, such as components. */
const keptFunctions = layout.keepFunctions.map((pattern) => new RegExp(pattern))

const isExemptName = (name) => name !== undefined && keptFunctions.some((pattern) => pattern.test(name))

/** A function that is the value of a method or accessor, which keeps its shape. */
function isMethodLike(node) {
	const { parent } = node
	return (
		parent !== undefined &&
		(ts.isMethodDeclaration(parent) ||
			ts.isMethodSignatureDeclaration(parent) ||
			ts.isGetAccessorDeclaration(parent) ||
			ts.isSetAccessorDeclaration(parent))
	)
}

const hasModifier = (node, kind) => (node.getModifiers() ?? []).some((modifier) => modifier.kind === kind)

/** The expression a body returns when it is one `return` statement with a value, or `undefined`. */
function returnedExpression(fn) {
	const { body } = fn
	if (body === undefined || !ts.isBlock(body) || body.statements.length !== 1) return undefined
	const [only] = body.statements
	return ts.isReturnStatement(only) ? only.expression : undefined
}

function arrowParamsText(source, fn) {
	const typeParams = (fn.typeParameters ?? []).map((parameter) => parameter.getText(source))
	const typeParamsText = typeParams.length > 0 ? `<${typeParams.join(", ")}>` : ""
	const parameters = fn.parameters
	const params = parameters.map((parameter) => parameter.getText(source)).join(", ")
	const [first] = parameters
	const needsParens =
		parameters.length !== 1 ||
		first.type !== undefined ||
		first.initializer !== undefined ||
		first.dotDotDotToken !== undefined ||
		!ts.isIdentifier(first.name) ||
		(first.modifiers ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.Decorator)
	return `${typeParamsText}${needsParens ? `(${params})` : params}`
}

const returnTypeText = (source, fn) => (fn.type === undefined ? "" : `: ${fn.type.getText(source)}`)

const asyncText = (fn) => (hasModifier(fn, ts.SyntaxKind.AsyncKeyword) ? "async " : "")

function toArrowFromSingleReturn(source, fn) {
	let expression = returnedExpression(fn).getText(source)
	if (expression.trimStart().startsWith("{")) expression = `(${expression})`
	return `${asyncText(fn)}${arrowParamsText(source, fn)}${returnTypeText(source, fn)} => ${expression}`
}

function toFunctionFromBlockArrow(source, arrow) {
	const typeParams = (arrow.typeParameters ?? []).map((parameter) => parameter.getText(source))
	const typeParamsText = typeParams.length > 0 ? `<${typeParams.join(", ")}>` : ""
	const params = arrow.parameters.map((parameter) => parameter.getText(source)).join(", ")
	return `${asyncText(arrow)}function ${typeParamsText}(${params})${returnTypeText(source, arrow)} ${arrow.body.getText(source)}`
}

/**
 * Each pass finds the nodes it rewrites and gives each one's new text, or `undefined` to leave it. A pass runs until it
 * finds nothing more to rewrite, rewriting the innermost nodes first, so an outer rewrite reads the inner ones done.
 */
const passes = [
	// Pass 1: remove names from function expressions.
	(source, node) => {
		if (!ts.isFunctionExpression(node) || node.name === undefined || isMethodLike(node)) return undefined
		const full = node.getText(source)
		const named = node.name.text
		const replaced = full
			.replace(new RegExp(`^async\\s+function\\s+${named}\\b`), "async function")
			.replace(new RegExp(`^function\\s+${named}\\b`), "function")
		return replaced === full ? undefined : replaced
	},
	// Pass 2: turn single-return function declarations into const arrows.
	(source, node) => {
		if (!ts.isFunctionDeclaration(node) || node.name === undefined || isExemptName(node.name.text)) return undefined
		if (node.asteriskToken !== undefined || node.body === undefined || returnedExpression(node) === undefined)
			return undefined
		const arrow = toArrowFromSingleReturn(source, node)
		if (hasModifier(node, ts.SyntaxKind.DefaultKeyword)) return `export default ${arrow}`
		if (hasModifier(node, ts.SyntaxKind.ExportKeyword)) return `export const ${node.name.text} = ${arrow}`
		return `const ${node.name.text} = ${arrow}`
	},
	// Pass 3: turn single-return anonymous function expressions into arrows.
	(source, node) => {
		if (!ts.isFunctionExpression(node) || node.name !== undefined || isMethodLike(node)) return undefined
		if (node.asteriskToken !== undefined || returnedExpression(node) === undefined) return undefined
		return toArrowFromSingleReturn(source, node)
	},
	// Pass 4: turn block-bodied arrows into anonymous functions.
	(source, node) => {
		if (!ts.isArrowFunction(node) || !ts.isBlock(node.body) || isMethodLike(node)) return undefined
		return toFunctionFromBlockArrow(source, node)
	},
]

/** One round of a pass: rewrites every node it finds that holds none of the others. */
function rewriteOnce(file, text, pass) {
	const source = ts.parse(file, text)
	const edits = []
	each(source, (node) => {
		if (node === source) return
		const replacement = pass(source, node)
		if (replacement !== undefined) edits.push({ start: node.getStart(source), end: node.end, replacement })
	})
	const innermost = edits.filter(
		(edit) => !edits.some((other) => other !== edit && other.start >= edit.start && other.end <= edit.end)
	)
	return innermost
		.sort((left, right) => right.start - left.start)
		.reduce((result, edit) => result.slice(0, edit.start) + edit.replacement + result.slice(edit.end), text)
}

function fixText(file, text) {
	let result = text
	for (const pass of passes)
		for (let next = rewriteOnce(file, result, pass); next !== result; next = rewriteOnce(file, result, pass))
			result = next
	return result
}

const program = Effect.gen(function* () {
	const isVendored = globMatcher(layout.vendored)
	const files = layout.sourceRoots
		.flatMap((root) => scanGlob(`${root}/**/*.{ts,tsx}`, process.cwd()))
		.filter((file) => !isVendored(file))

	let changed = 0
	let failed = 0
	for (const file of files) {
		const before = fs.readFileSync(file, "utf8")
		const outcome = yield* Effect.try(() => fixText(file, before)).pipe(Effect.result)
		if (Result.isFailure(outcome)) {
			failed += 1
			yield* Effect.logError(`FAILED ${file}: ${outcome.failure}`)
		} else if (outcome.success !== before) {
			changed += 1
			fs.writeFileSync(file, outcome.success)
		}
	}

	yield* Effect.log(`Updated ${changed} / ${files.length} source files (${failed} failed)`)
})

NodeRuntime.runMain(program)
