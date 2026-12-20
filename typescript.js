import { createRequire } from "node:module"
import path from "node:path"
import { pathToFileURL } from "node:url"

/**
 * The project's own TypeScript 7, so a checker and the flags read from it come from one copy. Falls back to the copy
 * this package can see when the project has none.
 */
function resolve(specifier) {
	try {
		return createRequire(path.join(process.cwd(), "package.json")).resolve(specifier)
	} catch {
		return createRequire(import.meta.url).resolve(specifier)
	}
}

const ast = await import(pathToFileURL(resolve("typescript/ast")).href)
const api = await import(pathToFileURL(resolve("typescript/sync")).href)

let compiler

/**
 * The compiler process every check shares. TypeScript 7 runs as a native process that answers
 * synchronous requests over a pipe, which needs Node: Bun can't read a child's pipe synchronously.
 */
function compilerProcess() {
	if (compiler !== undefined) return compiler
	if (process.versions.bun !== undefined)
		throw new Error(
			"The TypeScript 7 checks run under Node. Start them with `effect-domain` or Oxlint, which both use Node."
		)
	compiler = new api.API({ cwd: process.cwd() })
	return compiler
}

/** Calls `visit` on each child of `node`, and stops at the first that returns a truthy value, which it returns. */
const forEachChild = (node, visit) => node.forEachChild(visit)

/** A node's modifiers without its decorators, or `undefined` when it has none. */
const getModifiers = (node) => node.getModifiers()

/** The script kind of a file by its extension: TSX for `.tsx` and `.jsx`, TS otherwise. */
const scriptKindOf = (file) => (/\.[jt]sx$/.test(file) ? ast.ScriptKind.TSX : ast.ScriptKind.TS)

/**
 * Parses one file without type information. The tree stays readable after the compiler lets the file go, so nothing
 * needs to release it.
 */
function parse(file, text) {
	const retained = compilerProcess().createSourceFile(path.resolve(file), text, { scriptKind: scriptKindOf(file) })
	const { sourceFile } = retained
	retained.dispose()
	return sourceFile
}

/** Reads a `tsconfig.json`: its files and compiler options, with `extends` followed. */
function readConfig(configPath) {
	const parsed = compilerProcess().parseConfigFile(path.resolve(configPath))
	if (parsed.errors.length > 0) throw new Error(api.flattenDiagnosticMessage(parsed.errors[0], "\n"))
	return parsed
}

/**
 * Resolves import specifiers with compiler options, as the compiler does. Gives the resolved module, or `undefined` when
 * the specifier names no file. Remembers each answer, so a file asked for twice costs one request.
 */
function moduleResolver(options) {
	const resolver = compilerProcess().createModuleResolver(options)
	const answers = new Map()
	return (specifier, containingFile) => {
		const directory = path.dirname(path.resolve(containingFile))
		const key = `${directory}\0${specifier}`
		if (!answers.has(key)) answers.set(key, resolver.resolveModuleName(specifier, directory).resolvedModule)
		return answers.get(key)
	}
}

/**
 * The program's checker, with the symbol of each node remembered. Each question to the compiler is a round trip to its
 * process, about 60 µs, and the checks ask for the symbols of the same identifiers many times, so `prefetchSymbols`
 * asks for every identifier of a file at once, about 5 µs each.
 */
function rememberingChecker(checker) {
	const symbols = new Map()
	const aliased = new Map()
	function getSymbolAtLocation(node) {
		if (!symbols.has(node)) symbols.set(node, checker.getSymbolAtLocation(node))
		return symbols.get(node)
	}
	function getAliasedSymbol(symbol) {
		if (!aliased.has(symbol.id)) aliased.set(symbol.id, checker.getAliasedSymbol(symbol))
		return aliased.get(symbol.id)
	}
	/** Asks for the symbol of every identifier in `source` that the checker doesn't know yet, in one request. */
	function prefetchSymbols(source) {
		const identifiers = []
		const visit = (node) => {
			if (ast.isIdentifier(node) && !symbols.has(node)) identifiers.push(node)
			node.forEachChild(visit)
		}
		visit(source)
		if (identifiers.length === 0) return
		const found = checker.getSymbolAtLocation(identifiers)
		identifiers.forEach((node, index) => symbols.set(node, found[index]))
	}
	return new Proxy(checker, {
		get(target, key) {
			if (key === "getSymbolAtLocation") return getSymbolAtLocation
			if (key === "getAliasedSymbol") return getAliasedSymbol
			if (key === "prefetchSymbols") return prefetchSymbols
			const value = target[key]
			return typeof value === "function" ? value.bind(target) : value
		},
	})
}

/**
 * Builds the program of a `tsconfig.json` and its checker. `program.getSourceFileNames()` lists every file the
 * program reads, libraries included.
 */
function createProgram(fileNames, options) {
	const program = compilerProcess().createProgram(fileNames, options)
	return {
		checker: rememberingChecker(program.getProject().checker),
		getSourceFile: (file) => program.getSourceFile(path.resolve(file)),
		getSourceFileNames: () => program.getSourceFileNames(),
	}
}

/** The members of a union type, or the type itself when it is no union. */
const unionParts = (type) => (type.isUnionType() ? type.getTypes() : [type])

/** Where a symbol is declared, as syntax nodes. Empty for `undefined`. */
const declarationsOf = (symbol) =>
	(symbol?.declarations ?? []).flatMap((handle) => {
		const node = handle.resolve()
		return node === undefined ? [] : [node]
	})

/** The declaration that gives a symbol its value, as a syntax node, or `undefined`. */
const valueDeclarationOf = (symbol) => symbol?.valueDeclaration?.resolve()

const ts = {
	...ast,
	TypeFlags: api.TypeFlags,
	SymbolFlags: api.SymbolFlags,
	ObjectFlags: api.ObjectFlags,
	forEachChild,
	unionParts,
	declarationsOf,
	valueDeclarationOf,
	getModifiers,
	parse,
	readConfig,
	moduleResolver,
	createProgram,
}

// Start the compiler as soon as a check loads this module. Inside Oxlint the process soon reserves gigabytes of memory,
// and Linux then refuses to fork it, so a compiler started later by a rule fails with `spawn ENOMEM`.
if (process.versions.bun === undefined) compilerProcess()

export default ts
