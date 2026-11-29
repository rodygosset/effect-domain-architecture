import { isEffectUiFrontend } from "../project.js"

/** A module of Effect UI or of one of its packages, such as `@effect/ui/html` or `@effect/ui-opentui`. */
const isEffectUiSource = (source) =>
	source === "@effect/ui" || source.startsWith("@effect/ui/") || source.startsWith("@effect/ui-")

/** The last segment of a module path, as `Html` for `@effect/ui/html/Html`. */
const lastSegment = (source) => source.split("/").at(-1)

/** The namespaces whose members type a view builder, and those members. */
const builderMembers = {
	Html: new Set(["H"]),
	OpenTui: new Set(["H"]),
	Native: new Set(["H"]),
	View: new Set(["Helper", "WithTags"]),
}

/** The types a view builder is imported as by name. */
const builderNames = new Set(["H", "Helper", "WithTags"])

/** The name an import specifier brings in, which a string literal may spell. */
const importedName = (node) => (node.type === "Identifier" ? node.name : node.value)

/**
 * The Effect UI imports of a module: local names of the namespaces that hold a view builder type, such as `Html` from
 * `import { Html } from "@effect/ui/html"`, and local names of the builder types imported by name.
 */
function effectUiImports(program) {
	const namespaces = new Map()
	const builders = new Set()
	for (const statement of program.body) {
		if (statement.type !== "ImportDeclaration" || typeof statement.source.value !== "string") continue
		const source = statement.source.value
		if (!isEffectUiSource(source)) continue
		for (const specifier of statement.specifiers) {
			if (specifier.type === "ImportNamespaceSpecifier") {
				const members = builderMembers[lastSegment(source)]
				if (members !== undefined) namespaces.set(specifier.local.name, members)
			} else if (specifier.type === "ImportSpecifier") {
				const name = importedName(specifier.imported)
				if (builderMembers[name] !== undefined) namespaces.set(specifier.local.name, builderMembers[name])
				else if (builderNames.has(name)) builders.add(specifier.local.name)
			}
		}
	}
	return { namespaces, builders }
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

const isCapitalCase = (name) => /^[A-Z]/.test(name)

/** The name to suggest: `View` for `view`, `More` for `moreView`, and the name with a capital first letter otherwise. */
function suggestedName(name) {
	const subject = name.replace(/View$/, "")
	return subject === "" ? "View" : `${subject[0].toUpperCase()}${subject.slice(1)}`
}

const rule = {
	meta: {
		type: "suggestion",
		docs: {
			description:
				"Name view functions in CapitalCase, like components, as Effect UI's guide says: a function whose first parameter is a view builder (`Html.H<M>`, `OpenTui.H<M>` or `View.Helper`) is `Card`, never `card` or `cardView`. Applies only when the project's frontend is Effect UI.",
		},
		schema: [],
	},
	create(context) {
		if (!isEffectUiFrontend) return {}
		let imports = { namespaces: new Map(), builders: new Set() }
		let aliases = new Map()

		/** Whether a type names a view builder, following the module's own type aliases. */
		function isBuilderType(type, seen = new Set()) {
			if (type?.type !== "TSTypeReference") return false
			const typeName = type.typeName
			if (typeName.type === "TSQualifiedName")
				return (
					typeName.left.type === "Identifier" &&
					imports.namespaces.get(typeName.left.name)?.has(typeName.right.name) === true
				)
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
			context.report({
				node,
				message: `${shown} takes a view builder first, so it is a view function. Effect UI's guide says: "Name view functions in CapitalCase, like components (for example, \`Card\` and \`Field\`)." Name it ${suggestedName(name)}. See docs/NAMING.md, View functions.`,
			})
		}

		return {
			Program(program) {
				imports = effectUiImports(program)
				aliases = typeAliases(program)
				for (const statement of program.body) {
					const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement
					if (declaration?.type !== "VariableDeclaration") continue
					for (const declarator of declaration.declarations) {
						const object = declarator.id.type === "Identifier" ? objectLiteral(declarator.init) : undefined
						if (object === undefined) continue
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
				if (node.id != null) check(node.id, node, node.id.name)
			},
			VariableDeclarator(node) {
				if (node.id.type === "Identifier" && node.parent.kind === "const" && isFunction(node.init))
					check(node.id, node.init, node.id.name)
			},
		}
	},
}

export default rule
