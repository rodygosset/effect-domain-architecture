import { holdsName, startsWithName } from "../effectUi.js"
import { viewModuleAt } from "../project.js"

/** The node that names each export of a module, by exported name. */
function exportNodes(program) {
	const nodes = new Map()
	for (const statement of program.body) {
		if (statement.type !== "ExportNamedDeclaration" || statement.source != null) continue
		const declaration = statement.declaration
		if (declaration?.type === "VariableDeclaration")
			for (const declarator of declaration.declarations)
				if (declarator.id.type === "Identifier") nodes.set(declarator.id.name, declarator.id)
		if (declaration?.id?.type === "Identifier") nodes.set(declaration.id.name, declaration.id)
		for (const specifier of statement.specifiers ?? []) {
			const exported = specifier.exported
			nodes.set(exported.type === "Identifier" ? exported.name : exported.value, exported)
		}
	}
	return nodes
}

const capitalized = (name) => `${name[0].toUpperCase()}${name.slice(1)}`

const rule = {
	meta: {
		type: "suggestion",
		docs: {
			description:
				"Name the exports of a view module, a module of an Effect UI frontend that exports a view function and makes no component, for the module, as Effect UI's kit does. Its main view function takes the module's name (`Button.ts` exports `Button`), each other exported view function starts with it (`DialogTrigger`), and every other export holds it (`ButtonProps`, `menuFilter`). Callers import these names as they are, so each one says which module it comes from. Applies only when the project's frontend is Effect UI.",
		},
		schema: [],
	},
	create(context) {
		const viewModule = viewModuleAt(context.filename, context.sourceCode.text)
		if (viewModule === undefined) return {}
		// A module whose file name another module of its package shares reads as its folder's and file's names, as
		// InventoryRow for inventory/row.ts. Its exports may carry either name, and messages give the preferred one.
		const module = viewModule.name
		const startsWithModule = (name) => viewModule.names.some((each) => startsWithName(name, each))
		const holdsModule = (name) => viewModule.names.some((each) => holdsName(name, each))
		return {
			Program(program) {
				const nodes = exportNodes(program)
				for (const entry of viewModule.exports) {
					const node = nodes.get(entry.name)
					if (node === undefined) continue
					// view-function-names reports a view function named in lowercase, with the name to give it.
					if (entry.isView && /^[A-Z]/.test(entry.name) && !startsWithModule(entry.name))
						context.report({
							node,
							message: `${entry.name} is a view function this view module exports. Effect UI's kit names a module's main view function after the module and starts each other one with it: Button.ts exports Button, and Dialog.ts exports DialogTrigger. Name it ${module} if it is this module's main view function, or ${module}${entry.name}. See docs/NAMING.md, View functions.`,
						})
					else if (!entry.isView && !holdsModule(entry.name))
						context.report({
							node,
							message: `${entry.name} is exported by a view module, which callers import by name, so the name must say which module it comes from. Put the module's name ${module} in it, as Effect UI's kit names ButtonProps in Button.ts and menuFilter in Menu.ts: ${/^[A-Z]/.test(entry.name) ? `${module}${entry.name}` : `${entry.name.replace(/^[a-z]+/, (verb) => `${verb}${module}`)} or ${module[0].toLowerCase()}${module.slice(1)}${capitalized(entry.name)}`}. See docs/NAMING.md, View functions.`,
						})
				}
			},
		}
	},
}

export default rule
