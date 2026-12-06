import {
	builderMembers,
	builderNames,
	isEffectUiEntry,
	isEffectUiSource,
	lastSegment,
	startsWithName,
} from "../effectUi.js"
import { isEffectUiFrontend, viewModuleAt } from "../project.js"

/** The name an import specifier brings in, which a string literal may spell. */
const importedName = (node) => (node.type === "Identifier" ? node.name : node.value)

/**
 * The Effect UI imports of a module: local names of the namespaces that hold a view builder type, such as `Html` from
 * `import { Html } from "@effect/ui/html"`, local names of the builder types imported by name, and local names of the
 * package entries imported as a namespace, such as `Ui` from `import * as Ui from "@effect/ui"`, read as `Ui.View`.
 */
function effectUiImports(program) {
	const namespaces = new Map()
	const builders = new Set()
	const entries = new Set()
	for (const statement of program.body) {
		if (statement.type !== "ImportDeclaration" || typeof statement.source.value !== "string") continue
		const source = statement.source.value
		if (!isEffectUiSource(source)) continue
		for (const specifier of statement.specifiers) {
			if (specifier.type === "ImportNamespaceSpecifier") {
				const members = builderMembers[lastSegment(source)]
				if (members !== undefined) namespaces.set(specifier.local.name, members)
				if (isEffectUiEntry(source)) entries.add(specifier.local.name)
			} else if (specifier.type === "ImportSpecifier") {
				const name = importedName(specifier.imported)
				if (builderMembers[name] !== undefined) namespaces.set(specifier.local.name, builderMembers[name])
				else if (builderNames.has(name)) builders.add(specifier.local.name)
			}
		}
	}
	return { namespaces, builders, entries }
}

/** The type aliases a module declares at its top, exported or not, by name. */
function typeAliases(program) {
	const aliases = new Map()
	for (const statement of program.body) {
		const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement
		if (declaration?.type === "TSTypeAliasDeclaration") aliases.set(declaration.id.name, declaration.typeAnnotation)
	}
	return aliases
}

/** The object a module-level const holds, without `as const` or `satisfies` around it. */
function objectLiteral(node) {
	let current = node
	while (current?.type === "TSAsExpression" || current?.type === "TSSatisfiesExpression") current = current.expression
	return current?.type === "ObjectExpression" ? current : undefined
}

const isFunction = (node) => node?.type === "ArrowFunctionExpression" || node?.type === "FunctionExpression"

/** The function a `const` holds, without `as` or `satisfies` around it, as `functionOf` in `effectUi.js` reads it. */
function functionOf(node) {
	let current = node
	while (current?.type === "TSAsExpression" || current?.type === "TSSatisfiesExpression") current = current.expression
	return isFunction(current) ? current : undefined
}

const isCapitalCase = (name) => /^[A-Z]/.test(name)

/** The local names a module exports: declarations marked `export`, and names in `export { … }` and `export default`. */
function exportedNames(program) {
	const names = new Set()
	for (const statement of program.body) {
		if (statement.type === "ExportNamedDeclaration") {
			const declaration = statement.declaration
			if (declaration?.type === "FunctionDeclaration" && declaration.id != null) names.add(declaration.id.name)
			if (declaration?.type === "VariableDeclaration")
				for (const declarator of declaration.declarations)
					if (declarator.id.type === "Identifier") names.add(declarator.id.name)
			if (statement.source == null)
				for (const specifier of statement.specifiers)
					if (specifier.local.type === "Identifier") names.add(specifier.local.name)
		} else if (statement.type === "ExportDefaultDeclaration" && statement.declaration.type === "Identifier")
			names.add(statement.declaration.name)
	}
	return names
}

/** Whether a declaration sits at the top of its module, where an export may name it. */
const isTopLevel = (node) =>
	node.parent?.type === "Program" ||
	(node.parent?.type === "ExportNamedDeclaration" && node.parent.parent?.type === "Program")

const capitalized = (name) => `${name[0].toUpperCase()}${name.slice(1)}`

/**
 * The name to suggest, or `undefined` when the name says nothing but `view`. An exported view function of a view module
 * takes the module's name, `Menu` for `view`, or starts with it, `MenuMore` for `moreView`. Any other drops a `View`
 * suffix and starts with a capital, `More` for `moreView`.
 */
function suggestedName(name, moduleName) {
	const subject = name.replace(/(?:^v|V)iew$/, "")
	if (moduleName === undefined) return subject === "" ? undefined : capitalized(subject)
	if (subject === "") return moduleName
	const capital = capitalized(subject)
	return startsWithName(capital, moduleName) ? capital : `${moduleName}${capital}`
}

const rule = {
	meta: {
		type: "suggestion",
		docs: {
			description:
				"Name exported view functions in CapitalCase, like components, as Effect UI's guide says: an exported function whose first parameter is a view builder (`Html.H<M>`, `OpenTui.H<M>`, `Native.H<M>`, `View.Helper` or `View.WithTags`) is `Card`, never `card` or `cardView`. An exported view function of a view module takes the module's name or starts with it, as `Button.ts` exports `Button` in Effect UI's kit. A view function the module keeps to itself is camelCase, which check-program's `local-view-names` checks. Applies only when the project's frontend is Effect UI.",
		},
		schema: [],
	},
	create(context) {
		if (!isEffectUiFrontend) return {}
		let imports = { namespaces: new Map(), builders: new Set(), entries: new Set() }
		let aliases = new Map()
		let exported = new Set()
		/** The local names of the view functions the module exports, when it is a view module, and its name. */
		const viewModule = viewModuleAt(context.filename, context.sourceCode.text)
		const exportedViews = new Set(
			viewModule?.exports.filter((entry) => entry.isView).map((entry) => entry.local) ?? []
		)

		/** Whether a type names a view builder, following the module's own type aliases. */
		function isBuilderType(type, seen = new Set()) {
			if (type?.type !== "TSTypeReference") return false
			const typeName = type.typeName
			if (typeName.type === "TSQualifiedName") {
				const left = typeName.left
				// `Ui.View.Helper`, where `Ui` is a package entry such as `@effect/ui`.
				const isEntryMember =
					left.type === "TSQualifiedName" &&
					left.left.type === "Identifier" &&
					imports.entries.has(left.left.name)
				const members =
					left.type === "Identifier"
						? imports.namespaces.get(left.name)
						: isEntryMember
							? builderMembers[left.right.name]
							: undefined
				return members?.has(typeName.right.name) === true
			}
			if (typeName.type !== "Identifier") return false
			if (imports.builders.has(typeName.name)) return true
			const alias = aliases.get(typeName.name)
			if (alias === undefined || seen.has(typeName.name)) return false
			return isBuilderType(alias, new Set([...seen, typeName.name]))
		}

		const takesBuilder = (fn) => {
			const [first] = fn.params
			return first?.type === "Identifier" && isBuilderType(first.typeAnnotation?.typeAnnotation)
		}

		function check(node, fn, name, shown = name) {
			if (isCapitalCase(name) || !takesBuilder(fn)) return
			const suggestion = suggestedName(name, exportedViews.has(shown) ? viewModule.name : undefined)
			context.report({
				node,
				message: `${shown} takes a view builder first, so it is a view function. Effect UI's guide says: "Name view functions in CapitalCase, like components (for example, \`Card\` and \`Field\`)." ${suggestion === undefined ? "Name it for what it draws, such as Card." : `Name it ${suggestion}.`} See docs/NAMING.md, View functions.`,
			})
		}

		return {
			Program(program) {
				imports = effectUiImports(program)
				aliases = typeAliases(program)
				exported = exportedNames(program)
				for (const statement of program.body) {
					const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement
					if (declaration?.type !== "VariableDeclaration") continue
					for (const declarator of declaration.declarations) {
						const object = declarator.id.type === "Identifier" ? objectLiteral(declarator.init) : undefined
						if (object === undefined || !exported.has(declarator.id.name)) continue
						for (const property of object.properties)
							if (property.type === "Property" && !property.computed && isFunction(property.value)) {
								const key = property.key.type === "Identifier" ? property.key.name : property.key.value
								if (typeof key === "string")
									check(property.key, property.value, key, `${declarator.id.name}.${key}`)
							}
					}
				}
			},
			FunctionDeclaration(node) {
				if (node.id != null && isTopLevel(node) && exported.has(node.id.name))
					check(node.id, node, node.id.name)
			},
			VariableDeclarator(node) {
				const fn = node.parent.kind === "const" ? functionOf(node.init) : undefined
				if (
					node.id.type === "Identifier" &&
					fn !== undefined &&
					isTopLevel(node.parent) &&
					exported.has(node.id.name)
				)
					check(node.id, fn, node.id.name)
			},
		}
	},
}

export default rule
