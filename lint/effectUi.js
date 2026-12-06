import fs from "node:fs"
import path from "node:path"
import ts from "../typescript.js"

/** A module of Effect UI or of one of its packages, such as `@effect/ui/html` or `@effect/ui-opentui`. */
export const isEffectUiSource = (source) =>
	source === "@effect/ui" || source.startsWith("@effect/ui/") || source.startsWith("@effect/ui-")

/** The last segment of a module path, as `Html` for `@effect/ui/html/Html`. */
export const lastSegment = (source) => source.split("/").at(-1)

/**
 * Whether an Effect UI module is a package entry, such as `@effect/ui` or `@effect/ui/html`, rather than one module
 * such as `@effect/ui/html/Html`. An entry re-exports its modules as namespaces, so `import * as Ui from "@effect/ui"`
 * reads them as `Ui.Component` and `Ui.View`. Modules are named in PascalCase and entries in lowercase.
 */
export const isEffectUiEntry = (source) => isEffectUiSource(source) && /^[a-z]/.test(lastSegment(source))

/** The namespaces whose members type a view builder, and those members. */
export const builderMembers = {
	Html: new Set(["H"]),
	OpenTui: new Set(["H"]),
	Native: new Set(["H"]),
	View: new Set(["Helper", "WithTags"]),
}

/** The types a view builder is imported as by name. */
export const builderNames = new Set(["H", "Helper", "WithTags"])

/** The namespaces whose `component` function starts a component, as in `Html.component({ name }).make({ view })`. */
const rendererNamespaces = new Set(["Html", "OpenTui", "Native"])

/** The members of Effect UI's `Component` module that return a component. */
const componentFunctions = new Set(["make", "lazy", "provide"])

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
 * Whether the project in `root` builds its frontend with Effect UI. `frontend.framework` in `architecture.config.ts`
 * decides when it is set: `"effect-ui"` for yes, any other value for no. Otherwise it is yes when the project's root
 * `package.json`, or the nearest `package.json` above `frontend.app`, `frontend.root` or `frontend.pages`, depends on
 * `@effect/ui`.
 */
export function isEffectUiProject(root, frontend = {}) {
	if (frontend.framework !== undefined) return frontend.framework === "effect-ui"
	const folders = [".", frontend.app, frontend.root, frontend.pages].filter((folder) => folder !== undefined)
	return folders
		.map((folder) => nearestPackage(root, folder))
		.some((file) => file !== undefined && dependsOn(file, "@effect/ui"))
}

/** The words of a name, split where camelCase or PascalCase starts a new word, in lowercase. */
export const wordsOf = (name) =>
	name
		.split(/[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/)
		.filter((word) => word !== "")
		.map((word) => word.toLowerCase())

/**
 * The name a module reads as: its file's base name in PascalCase, as `ListRow` for `listRow.ts`, or its folder's for an
 * `index.ts`.
 */
export function moduleNameOf(file) {
	const base = path.basename(file).replace(/\.[cm]?[jt]sx?$/, "")
	const name = base === "index" ? path.basename(path.dirname(file)) : base
	return wordsOf(name)
		.map((word) => `${word[0].toUpperCase()}${word.slice(1)}`)
		.join("")
}

/** Whether `name` starts with `prefix` as whole words: `MenuTrigger` and `Menu` start with `Menu`, `Menus` does not. */
export const startsWithName = (name, prefix) =>
	name.startsWith(prefix) && (name.length === prefix.length || /[A-Z0-9_]/.test(name[prefix.length]))

/** Whether the words of `module` appear in `name` in a row, in any case, as `Button` in `toButtonIconClassName`. */
export function holdsName(name, module) {
	const words = wordsOf(name)
	const moduleWords = wordsOf(module)
	return words.some((_, start) => moduleWords.every((word, index) => words[start + index] === word))
}

const nameText = (node) => (ts.isIdentifier(node) || ts.isStringLiteral(node) ? node.text : undefined)

/**
 * The Effect UI imports of a source file: what types a view builder, what starts a component, and what defines a
 * query. `entries` holds the
 * local names of package entries imported as a namespace, as `Ui` of `import * as Ui from "@effect/ui"`, whose members
 * `Ui.Component` and `Ui.View` read like the named imports `Component` and `View`.
 */
function effectUiImports(source) {
	const namespaces = new Map()
	const builders = new Set()
	const renderers = new Set()
	const components = new Set()
	const queries = new Set()
	const entries = new Set()
	for (const statement of source.statements) {
		if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
		const from = statement.moduleSpecifier.text
		const bindings = statement.importClause?.namedBindings
		if (!isEffectUiSource(from) || bindings === undefined) continue
		if (ts.isNamespaceImport(bindings)) {
			const last = lastSegment(from)
			const local = bindings.name.text
			if (isEffectUiEntry(from)) entries.add(local)
			if (builderMembers[last] !== undefined) namespaces.set(local, builderMembers[last])
			if (rendererNamespaces.has(last)) renderers.add(local)
			if (last === "Component") components.add(local)
			if (last === "Query") queries.add(local)
			continue
		}
		for (const element of bindings.elements) {
			const imported = nameText(element.propertyName ?? element.name)
			const local = element.name.text
			if (builderMembers[imported] !== undefined) namespaces.set(local, builderMembers[imported])
			else if (builderNames.has(imported)) builders.add(local)
			if (rendererNamespaces.has(imported)) renderers.add(local)
			if (imported === "Component") components.add(local)
			if (imported === "Query") queries.add(local)
		}
	}
	return { namespaces, builders, renderers, components, queries, entries }
}

/**
 * The name of the Effect UI module an expression or a qualified type name reads, as `Component` for `Component` when
 * imported so and for `Ui.Component` when `Ui` is a package entry, or `undefined`. `local` maps an imported local name
 * to the module it is.
 */
function effectUiModuleOf(node, imports, local) {
	if (ts.isIdentifier(node)) return local(node.text)
	const [left, right] = ts.isQualifiedName(node)
		? [node.left, node.right]
		: ts.isPropertyAccessExpression(node)
			? [node.expression, node.name]
			: []
	if (left === undefined || !ts.isIdentifier(left) || !imports.entries.has(left.text)) return undefined
	return right.text
}

const hasModifier = (node, kind) =>
	ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === kind)

/** The function a `const` holds, without parentheses, `as` or `satisfies` around it. */
function functionOf(node) {
	let current = node
	while (
		current !== undefined &&
		(ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isSatisfiesExpression(current))
	)
		current = current.expression
	return current !== undefined && (ts.isArrowFunction(current) || ts.isFunctionExpression(current))
		? current
		: undefined
}

/** The calls under `node` that make a component, as `Html.component(...)` or `Component.make(...)`. */
function componentCallsIn(node, imports) {
	// A renderer imported by name reads as `Html`, which stands for any of them here.
	const localModule = (name) =>
		imports.renderers.has(name) ? "Html" : imports.components.has(name) ? "Component" : undefined
	return callsIn(
		node,
		imports,
		localModule,
		(owner, member) =>
			(member === "component" && rendererNamespaces.has(owner)) ||
			(componentFunctions.has(member) && owner === "Component")
	)
}

/** The calls under `node` of a member of an Effect UI module that `isWanted` picks, by module and member name. */
function callsIn(node, imports, localModule, isWanted) {
	const found = []
	function visit(child) {
		if (ts.isCallExpression(child) && ts.isPropertyAccessExpression(child.expression)) {
			const owner = effectUiModuleOf(child.expression.expression, imports, localModule)
			if (isWanted(owner, child.expression.name.text)) found.push(child)
		}
		ts.forEachChild(child, visit)
	}
	visit(node)
	return found
}

/**
 * Whether the source file calls something that makes a component: `Html.component(...)` or `Component.make(...)`, also
 * read through a package entry, as `Ui.Component.make(...)`.
 */
const definesComponent = (source, imports) => componentCallsIn(source, imports).length > 0

/** The members of Effect UI's `Query` module that define a query. */
const queryFunctions = new Set(["Service", "InfiniteService", "StreamService", "make"])

/**
 * The calls in a source file that define a query: `Query.Service<Self>()(...)`, `Query.InfiniteService`,
 * `Query.StreamService` or `Query.make`, also read through a package entry, as `Ui.Query.Service`. Each call is the one
 * that names the member, as `Query.Service<Self>()`.
 *
 * @param {ts.SourceFile} source
 */
export function queryDefinitionsIn(source) {
	const imports = effectUiImports(source)
	const localModule = (name) => (imports.queries.has(name) ? "Query" : undefined)
	return callsIn(source, imports, localModule, (owner, member) => owner === "Query" && queryFunctions.has(member))
}

/**
 * The module of an Effect UI frontend a source file is when it draws with `h`, or `undefined`. A component module makes
 * a component, with `Html.component`, `Component.make`, `Component.lazy` or `Component.provide`. A view module exports at
 * least one view function, a function whose first parameter is typed as an Effect UI view builder, and makes no
 * component. Either reads as `name`, its file's base name in PascalCase.
 *
 * - `kind` is `"component"` or `"view"`.
 * - `exports` lists each name it exports, the local name it exports, and whether that name is a view function.
 * - `components` lists the module-level `const` bindings that make a component, as `NotePage` and `NotePageNoDeps`.
 * - `views` lists the module-level view functions, exported or not.
 */
function uiModuleIn(file, text) {
	const source = ts.createSourceFile(
		file,
		text,
		ts.ScriptTarget.Latest,
		false,
		file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
	)
	const imports = effectUiImports(source)
	if (
		imports.namespaces.size === 0 &&
		imports.builders.size === 0 &&
		imports.entries.size === 0 &&
		imports.renderers.size === 0 &&
		imports.components.size === 0
	)
		return undefined
	const aliases = new Map()
	for (const statement of source.statements)
		if (ts.isTypeAliasDeclaration(statement)) aliases.set(statement.name.text, statement.type)

	function isBuilderType(type, seen = new Set()) {
		if (type === undefined || !ts.isTypeReferenceNode(type)) return false
		const typeName = type.typeName
		if (ts.isQualifiedName(typeName)) {
			const left = typeName.left
			const members = ts.isIdentifier(left)
				? imports.namespaces.get(left.text)
				: builderMembers[effectUiModuleOf(left, imports, () => undefined)]
			return members?.has(typeName.right.text) === true
		}
		if (imports.builders.has(typeName.text)) return true
		const alias = aliases.get(typeName.text)
		if (alias === undefined || seen.has(typeName.text)) return false
		return isBuilderType(alias, new Set([...seen, typeName.text]))
	}
	const takesBuilder = (fn) => {
		const [first] = fn.parameters
		return first !== undefined && ts.isIdentifier(first.name) && isBuilderType(first.type)
	}

	/** Each top-level declaration by local name, and whether it is a view function. */
	const declared = new Map()
	/** Each exported name, and the local name it exports. */
	const exported = new Map()
	const components = []
	for (const statement of source.statements) {
		const isExported =
			hasModifier(statement, ts.SyntaxKind.ExportKeyword) && !hasModifier(statement, ts.SyntaxKind.DefaultKeyword)
		if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
			declared.set(statement.name.text, takesBuilder(statement))
			if (isExported) exported.set(statement.name.text, statement.name.text)
		} else if (ts.isVariableStatement(statement)) {
			const isConst = (statement.declarationList.flags & ts.NodeFlags.Const) !== 0
			for (const declaration of statement.declarationList.declarations) {
				if (!ts.isIdentifier(declaration.name)) continue
				const fn = isConst ? functionOf(declaration.initializer) : undefined
				declared.set(declaration.name.text, fn !== undefined && takesBuilder(fn))
				if (isExported) exported.set(declaration.name.text, declaration.name.text)
				if (
					fn === undefined &&
					declaration.initializer !== undefined &&
					componentCallsIn(declaration.initializer, imports).length > 0
				)
					components.push(declaration.name.text)
			}
		} else if (
			ts.isClassDeclaration(statement) ||
			ts.isInterfaceDeclaration(statement) ||
			ts.isTypeAliasDeclaration(statement) ||
			ts.isEnumDeclaration(statement)
		) {
			if (statement.name === undefined) continue
			declared.set(statement.name.text, false)
			if (isExported) exported.set(statement.name.text, statement.name.text)
		} else if (
			ts.isExportDeclaration(statement) &&
			statement.moduleSpecifier === undefined &&
			statement.exportClause !== undefined &&
			ts.isNamedExports(statement.exportClause)
		) {
			for (const element of statement.exportClause.elements) {
				const name = nameText(element.name)
				const local = nameText(element.propertyName ?? element.name)
				if (name !== undefined && name !== "default" && local !== undefined) exported.set(name, local)
			}
		}
	}
	const exports = [...exported].map(([name, local]) => ({ name, local, isView: declared.get(local) === true }))
	const views = [...declared].filter(([, isView]) => isView).map(([name]) => name)
	const kind = definesComponent(source, imports)
		? "component"
		: exports.some((entry) => entry.isView)
			? "view"
			: undefined
	return kind === undefined ? undefined : { kind, name: moduleNameOf(file), exports, components, views }
}

/**
 * Whether a source file makes a component: it calls `Html.component(...)`, `Component.make(...)`, `Component.lazy(...)`
 * or `Component.provide(...)`, also read through a package entry, as `Ui.Component.make(...)`.
 */
export function makesComponent(file, text) {
	const source = ts.createSourceFile(
		file,
		text,
		ts.ScriptTarget.Latest,
		false,
		file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
	)
	return definesComponent(source, effectUiImports(source))
}

const cache = new Map()

/**
 * The module drawn with `h` that `file` is, as `uiModuleIn` reads it, from `text` when given and from disk otherwise,
 * or `undefined`. Cached by file, so the rules that ask about one module parse it once.
 */
export function uiModuleOf(file, text) {
	const key = path.resolve(file)
	const cached = cache.get(key)
	if (cached !== undefined && (text === undefined || cached.text === text)) return cached.module
	if (!/\.[cm]?tsx?$/.test(key) || /\.d\.[cm]?ts$/.test(key)) return undefined
	let source = text
	if (source === undefined) {
		try {
			source = fs.readFileSync(key, "utf8")
		} catch {
			return undefined
		}
	}
	const module = uiModuleIn(key, source)
	cache.set(key, { text: source, module })
	return module
}

/**
 * The view module `file` is, or `undefined`: a module that exports a view function and makes no component. See
 * `uiModuleOf`.
 */
export function viewModuleOf(file, text) {
	const module = uiModuleOf(file, text)
	return module?.kind === "view" ? module : undefined
}
