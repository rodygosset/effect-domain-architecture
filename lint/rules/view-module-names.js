import { holdsName, startsWithName } from "../effectUi.js"
import { uiModuleAt } from "../project.js"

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

/** The exports a component module names for its component: its Schemas, and the component without its Layers. */
const componentParts = /(Message|Model|Props|Events|NoDeps|Def)$/

const rule = {
	meta: {
		type: "suggestion",
		docs: {
			description:
				"Name the exports of a module drawn with `h` for the module, as Effect UI does. In a view module, one that exports a view function and makes no component, the main view function takes the module's name (`Button.ts` exports `Button`), each other exported view function starts with it (`DialogTrigger`), and every other export holds it (`ButtonProps`, `menuFilter`). In a component module, the component, each exported view function, and each Schema of the component starts with the module's name: `NoteEditor`, `NoteEditorNoDeps`, `NoteEditorMessage`, `NoteEditorEvents`; its Commands keep their own names. Callers import these names as they are, so each one says which module it comes from. Applies only when the project's frontend is Effect UI.",
		},
		schema: [],
	},
	create(context) {
		const viewModule = uiModuleAt(context.filename, context.sourceCode.text)
		if (viewModule === undefined) return {}
		const isComponentModule = viewModule.kind === "component"
		const components = new Set(viewModule.components)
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
							message: isComponentModule
								? `${entry.name} is a view function this component module exports. Callers import it by name, so it starts with the module's name, as Dialog.ts exports DialogTrigger: name it ${module}${entry.name}. See docs/NAMING.md, Name a component or view module for what it draws.`
								: `${entry.name} is a view function this view module exports. Effect UI's kit names a module's main view function after the module and starts each other one with it: Button.ts exports Button, and Dialog.ts exports DialogTrigger. Name it ${module} if it is this module's main view function, or ${module}${entry.name}. See docs/NAMING.md, View functions.`,
						})
					else if (
						isComponentModule &&
						!entry.isView &&
						(components.has(entry.local) || componentParts.test(entry.name)) &&
						!startsWithModule(entry.name)
					)
						context.report({
							node,
							message: `${entry.name} is exported by a component module, which callers import by name, so it starts with the module's name ${module}, as Effect UI's NoteEditor.ts exports NoteEditor, NoteEditorNoDeps and NoteEditorMessage. Name it ${components.has(entry.local) && !componentParts.test(entry.name) ? module : `${module}${entry.name}`}. See docs/NAMING.md, Name a component or view module for what it draws.`,
						})
					else if (!isComponentModule && !entry.isView && !holdsModule(entry.name))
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
