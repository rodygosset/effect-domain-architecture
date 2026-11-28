/** `FOO_BAR`: an uppercase letter, then only uppercase letters, digits, and underscores. */
const isShouting = (name) => /^[A-Z][A-Z0-9_]+$/.test(name)

function bannedMessage(name) {
	if (name === "Live" || name.endsWith("Layer"))
		return `Do not name this \`${name}\`. A module's default layer is \`layer\`, and every other layer adds a camelCase suffix for the difference (\`layerPostgres\`, \`layerStores\`); services take the group name, never \`Live\`. See docs/NAMING.md.`
	if (name.endsWith("Repository"))
		return "Do not suffix services `Repository`. Use the group name (`Orders`) and expose a `*Client` only for Atom HTTP wrappers. See docs/NAMING.md."
	if (name.endsWith("Schema") && name !== "Schema")
		return `Do not name this \`${name}\`. One name covers schema and type (\`Foo\` + \`typeof Foo.Type\`), never \`FooSchema\`. See docs/NAMING.md and docs/patterns/SCHEMA.md.`
	if (isShouting(name))
		return `Do not shout this binding (\`${name}\`). \`const\` already marks a constant; use camelCase (\`cellPageSize\`). See docs/NAMING.md.`
	return undefined
}

/**
 * The message for a namespace that imports or re-exports a module. A module of layers is named for what it puts
 * together, so callers read `Orders.layer`, never `OrdersLayer.layer`. `Layer` itself is Effect's module.
 */
function bannedNamespaceMessage(name) {
	if (name === "Live" || (name.endsWith("Layer") && name !== "Layer"))
		return `Do not name this namespace \`${name}\`. Name a module of layers for what it puts together, so callers read \`Orders.layer\` and \`Orders.layerPostgres\`, never \`OrdersLayer.layer\` or \`Live\`. See docs/NAMING.md.`
	return undefined
}

const rule = {
	meta: {
		type: "problem",
		docs: {
			description:
				"Enforce docs/NAMING.md name bans: no Live layers or *Layer namespaces, no *Repository services, no FooSchema, no SHOUTING constants.",
		},
	},
	create(context) {
		function check(node, name) {
			const message = name ? bannedMessage(name) : undefined
			if (message !== undefined) context.report({ node, message })
		}
		return {
			FunctionDeclaration: (node) => check(node.id ?? node, node.id?.name),
			VariableDeclarator(node) {
				if (node.id.type === "Identifier") check(node.id, node.id.name)
			},
			ClassDeclaration: (node) => check(node.id ?? node, node.id?.name),
			PropertyDefinition(node) {
				if (!node.computed && node.key.type === "Identifier") check(node.key, node.key.name)
			},
			ImportNamespaceSpecifier(node) {
				const message = bannedNamespaceMessage(node.local.name)
				if (message !== undefined) context.report({ node: node.local, message })
			},
			ExportAllDeclaration(node) {
				if (node.exported?.type !== "Identifier") return
				const message = bannedNamespaceMessage(node.exported.name)
				if (message !== undefined) context.report({ node: node.exported, message })
			},
		}
	},
}

export default rule
