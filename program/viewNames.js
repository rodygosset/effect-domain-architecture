import ts from "../typescript.js"
import { slash } from "./syntax.js"

/** A file of Effect UI, or of a package built on it such as its kit, where the types of nodes and builders live. */
const isEffectUiFile = (file) => /\/@effect\/ui(?:-[^/]+)?\//.test(slash(file))

const isEffectUiModuleName = (name) => /^@effect\/ui(?:-[^/]+)?(?:\/|$)/.test(name)

/** Whether a declaration is Effect UI's: in its package, or in a `declare module "@effect/ui…"` block that types it. */
function isEffectUiDeclaration(declaration) {
	if (isEffectUiFile(declaration.getSourceFile().fileName)) return true
	for (let node = declaration.parent; node !== undefined; node = node.parent)
		if (ts.isModuleDeclaration(node) && ts.isStringLiteral(node.name)) return isEffectUiModuleName(node.name.text)
	return false
}

/** The tags of a node of a view: an element, a text, a child component, or a slot's outlet. */
const nodeTags = new Set(["Element", "Text", "Child", "Outlet"])

const isDeclaredByEffectUi = (symbol) => symbol?.declarations?.some(isEffectUiDeclaration) === true

/** What a part of a returned type is: a node or a builder of Effect UI, a string a view shows as text, or neither. */
function kindOf(checker, type) {
	if ((type.flags & ts.TypeFlags.StringLike) !== 0) return "text"
	if (checker.isArrayType(type) || checker.isTupleType(type)) {
		const parts = checker.getTypeArguments(type).map((part) => drawingOf(checker, part))
		return parts.length > 0 && parts.every((part) => part === "node") ? "node" : "other"
	}
	// A builder, such as `h.div` or `h.ul.class("list")`, carries the phantom `~With` that Effect UI declares.
	if (isDeclaredByEffectUi(type.getProperty("~With"))) return "node"
	const tag = type.getProperty("_tag")
	if (!isDeclaredByEffectUi(tag)) return "other"
	const tagType = checker.getTypeOfSymbol(tag)
	const tags = tagType.isUnion() ? tagType.types : [tagType]
	return tags.every((part) => part.isStringLiteral() && nodeTags.has(part.value)) ? "node" : "other"
}

const absent = ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.BooleanLike

/**
 * `"node"` when a type is what a view draws: a node or a builder of Effect UI, an array of them, or a union of these with
 * `null`, `undefined`, `false` or text, as a view's children may be. Otherwise `"other"`.
 */
function drawingOf(checker, type) {
	const parts = (type.isUnion() ? type.types : [type]).filter((part) => (part.flags & absent) === 0)
	const kinds = parts.map((part) => kindOf(checker, part))
	return kinds.includes("node") && kinds.every((kind) => kind !== "other") ? "node" : "other"
}

/** Whether every call signature of a function type returns what a view draws. */
function returnsDrawing(checker, signatures) {
	return (
		signatures.length > 0 &&
		signatures.every((signature) => drawingOf(checker, checker.getReturnTypeOfSignature(signature)) === "node")
	)
}

/** An expression without `as`, `satisfies`, `!` and parentheses around it. */
function unwrapped(node) {
	let current = node
	while (
		current !== undefined &&
		(ts.isAsExpression(current) ||
			ts.isSatisfiesExpression(current) ||
			ts.isNonNullExpression(current) ||
			ts.isParenthesizedExpression(current))
	)
		current = current.expression
	return current
}

/** The method an initializer calls on an Effect UI value, such as `fragment` in `OrderDef.fragment(…)`, or undefined. */
function effectUiMethod(checker, initializer) {
	if (initializer === undefined || !ts.isCallExpression(initializer)) return undefined
	const callee = initializer.expression
	if (!ts.isPropertyAccessExpression(callee)) return undefined
	return isDeclaredByEffectUi(checker.getSymbolAtLocation(callee.name)) ? callee.name.text : undefined
}

/** The local names a module exports: declarations marked `export`, and names in `export { … }` and `export default`. */
function exportedNames(source) {
	const names = new Set()
	for (const statement of source.statements) {
		const isExported =
			statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true
		if (isExported && ts.isVariableStatement(statement))
			for (const declaration of statement.declarationList.declarations)
				if (ts.isIdentifier(declaration.name)) names.add(declaration.name.text)
		if (isExported && ts.isFunctionDeclaration(statement) && statement.name !== undefined)
			names.add(statement.name.text)
		if (
			ts.isExportDeclaration(statement) &&
			statement.moduleSpecifier === undefined &&
			statement.exportClause !== undefined &&
			ts.isNamedExports(statement.exportClause)
		)
			for (const element of statement.exportClause.elements)
				names.add((element.propertyName ?? element.name).text)
		if (ts.isExportAssignment(statement) && ts.isIdentifier(statement.expression))
			names.add(statement.expression.text)
	}
	return names
}

/** The camelCase name to suggest: `rowView` and `RowView` read as `row`, `Row` as `row`. Undefined for a bare `View`. */
function suggestedName(name) {
	const subject = name.replace(/View$/, "")
	return subject === "" ? undefined : `${subject[0].toLowerCase()}${subject.slice(1)}`
}

const guide = "See docs/NAMING.md, View functions."

/**
 * Runs `local-view-names` over the sources of an Effect UI project. A function, a fragment or a value that draws with
 * `h` and that its module keeps to itself is camelCase and named for what it draws, with no `View` suffix: `row`, not
 * `Row` or `rowView`. A component's own `Def.view(…)` may end in `View`, as Effect UI's `noteEditorView`. Exported
 * names are left to lint's `view-function-names` and `view-module-names`.
 */
export function auditViewNames(checker, sources, report) {
	for (const source of sources) {
		const exported = exportedNames(source)
		const isModuleLevel = (node) =>
			ts.isSourceFile(node.parent) ||
			(ts.isVariableDeclarationList(node.parent) &&
				ts.isVariableStatement(node.parent.parent) &&
				ts.isSourceFile(node.parent.parent.parent))
		function check(node, name, what, allowsViewSuffix) {
			const isCapital = /^[A-Z]/.test(name)
			const hasSuffix = /View$/.test(name) && !allowsViewSuffix
			if (!isCapital && !hasSuffix) return
			const suggestion = suggestedName(name)
			const fix =
				suggestion === undefined || suggestion === name
					? "Name it in camelCase for what it draws, such as row."
					: `Name it ${suggestion}, or a name that says what it draws.`
			const reason = isCapital
				? "PascalCase is for what a module exports, its components and view functions"
				: "a View suffix is for a component's own Def.view, as noteEditorView"
			report(
				source,
				node,
				"local-view-names",
				`${name} is ${what} that draws with h and that this module keeps to itself, so it is camelCase and named for what it draws: ${reason}. ${fix} ${guide}`
			)
		}
		function visit(node) {
			if (ts.isFunctionDeclaration(node) && node.name !== undefined && node.body !== undefined) {
				const isLocal = !isModuleLevel(node) || !exported.has(node.name.text)
				const signature = checker.getSignatureFromDeclaration(node)
				if (isLocal && signature !== undefined && returnsDrawing(checker, [signature]))
					check(node.name, node.name.text, "a function", false)
			} else if (
				ts.isVariableDeclaration(node) &&
				ts.isIdentifier(node.name) &&
				(!isModuleLevel(node) || !exported.has(node.name.text))
			) {
				const initializer = unwrapped(node.initializer)
				const method = effectUiMethod(checker, initializer)
				const type = checker.getTypeAtLocation(node.name)
				const signatures = type.getCallSignatures()
				const isFunction =
					initializer !== undefined &&
					(ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
				if (isFunction && returnsDrawing(checker, signatures))
					check(node.name, node.name.text, "a function", false)
				else if ((method === "fragment" || method === "view") && returnsDrawing(checker, signatures))
					check(node.name, node.name.text, `a ${method}`, method === "view")
				else if (signatures.length === 0 && drawingOf(checker, type) === "node")
					check(node.name, node.name.text, "a value", false)
			}
			ts.forEachChild(node, visit)
		}
		visit(source)
	}
}
