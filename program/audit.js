import path from "node:path"
import { appLayoutOf } from "../lint/appLayout.js"
import { isEffectUiProject, queryDefinitionsIn, uiModuleOf } from "../lint/effectUi.js"
import { globMatcher, rootOf } from "../lint/glob.js"
import { contextEntriesOf, moduleNamesOf, namespaceIn, namespaceNamesOf } from "../lint/moduleNames.js"
import ts from "../typescript.js"
import { compileLayout } from "./layout.js"
import { auditOptionality } from "./optionality.js"
import {
	each,
	functionSignature,
	imports,
	isBooleanType,
	isConceptModule,
	isExported,
	isTest,
	moduleWords,
	name,
	origin,
	repeatsModule,
	slash,
	verbs,
} from "./syntax.js"
import { auditViewNames } from "./viewNames.js"

const browserNames = new Set([
	"window",
	"document",
	"navigator",
	"location",
	"localStorage",
	"sessionStorage",
	"fetch",
	"setTimeout",
	"setInterval",
	"requestAnimationFrame",
])
const atomCreators = new Set([
	"make",
	"family",
	"map",
	"mapResult",
	"flatMap",
	"kvs",
	"writable",
	"set",
	"update",
	"runtime",
	"fn",
	"pull",
	"swr",
	"debounce",
])
/** Schema functions that turn a schema into a codec for a wire or storage format. */
const codecBuilders = new Set(["Schema.toCodecJson", "Schema.fromJsonString"])
const reactivityModules = /^(Atom|AtomHttpApi|AtomRegistry|AtomRpc|Hydration|Reactivity)$/

/**
 * A slice's public entries are its entry files and any root-level module made only of re-exports, such as a separately
 * loaded view. Everything else inside another slice is private.
 */
function isPublicEntry(layout, slice, relative, source) {
	if (layout.isEntryOf(slice, relative)) return true
	if (path.posix.dirname(relative) !== slice || !source) return false
	return (
		source.statements.length > 0 &&
		source.statements.every((statement) => ts.isExportDeclaration(statement) && statement.moduleSpecifier)
	)
}

/**
 * What a Schema class expression builds, such as `Order.NotFoundError` in `Order.NotFoundError.make()`: an error when its
 * instances carry a `_tag`, a message and a stack. Undefined for an expression that is not a Schema class.
 */
function schemaClass(checker, expression) {
	const type = checker.getTypeAtLocation(expression)
	const [construct] = type.getConstructSignatures()
	if (construct === undefined || !type.getProperty("make") || !type.getProperty("ast")) return undefined
	const instance = checker.getReturnTypeOfSignature(construct)
	return { isError: ["_tag", "message", "stack"].every((property) => instance.getProperty(property) !== undefined) }
}

/**
 * @typedef {object} Extension A project's own typed rules. check-program builds one from each function in
 *   `program.extensions` of `architecture.config.ts`, passing it the shared program.
 * @property {(file: string) => boolean} [isPure] Marks more frontend files as pure, such as a machine's update.
 * @property {(file: string) => boolean} [isTransparent] A pure module the purity graph doesn't follow, such as
 *   generated messages that are pure when called with a locale.
 * @property {(file: string) => boolean} [isRuntimeOwned] A module a pure module may not import.
 * @property {(source: ts.SourceFile, file: string, impure: (node: ts.Node, reason: string) => void) => void} [visit]
 *   Runs once per source file, and may mark a node as impure.
 * @property {() => void} [finish] Runs after every file was visited.
 */

/**
 * Audits the program with the TypeScript checker and the resolved value-import graph. `config` is the default export of
 * `architecture.config.ts`. Each extension adds a project's own typed rules.
 */
export function auditProgram(root, config, extensions = []) {
	const layout = compileLayout(root, config)
	const { isFeature, isPackageEntry, isFrontendNamespaceModule, isRuntimeModule, predicateName } = layout
	const configPath = path.join(root, "tsconfig.json")
	const parsed = ts.readConfig(configPath)
	const resolveModule = ts.moduleResolver(parsed.options)
	/** The file a specifier names from `file`, or `undefined`. */
	const resolvedFile = (specifier, file) => resolveModule(specifier, file)?.resolvedFileName
	const program = ts.createProgram(parsed.fileNames, parsed.options)
	/**
	 * A module whose one export takes the file's name, such as `notifyInvalidArea.ts`, whatever types it exports beside
	 * it. Consumers import that export by name.
	 */
	function isNamedForExport(file) {
		const exports = program.getSourceFile(file)?.statements.filter(isExported) ?? []
		const values = exports.filter(
			(statement) => !ts.isTypeAliasDeclaration(statement) && !ts.isInterfaceDeclaration(statement)
		)
		const exported = values.length === 0 ? exports : values
		const names = exported.flatMap((statement) =>
			ts.isVariableStatement(statement)
				? statement.declarationList.declarations.map((declaration) => name(declaration.name))
				: [name(statement.name)]
		)
		if (names.length !== 1) return false
		const [only] = names
		// `inventory/notify.ts` may export `inventoryNotify`, the name it reads as with its folder.
		return (
			only === path.basename(file, ".ts") ||
			moduleNames(file).some(
				(module) => only === module || only === `${module[0].toLowerCase()}${module.slice(1)}`
			)
		)
	}
	/**
	 * A module of an Effect UI frontend drawn with `h`, a component or a view module, which callers import by name and
	 * whose exports carry its name. It is no namespace, even when `frontend.namespaceModules` or a `presentation/` folder
	 * would make it one.
	 */
	const effectUi = isEffectUiProject(root, config.frontend ?? {})
	const isPartModule = globMatcher(config.frontend?.partModules ?? [])
	const isViewModule = (file) => effectUi && !isPartModule(layout.relative(file)) && uiModuleOf(file) !== undefined
	/** The Effect UI app `frontend.app` names, whose layout docs/NAMING.md, Lay out an Effect UI app, states. */
	const appLayout = appLayoutOf(config.frontend ?? {}, effectUi)
	/**
	 * A camelCase module below the root of the Effect UI app, such as `queries/orderQueries.ts` or `kit/typingPause.ts`,
	 * which is no test, no `index.ts` and no test helper in `test/`. Unless it draws with `h` or its one export takes its name, it is a namespace,
	 * listed in `frontend.namespaceModules` or not.
	 */
	const isAppModule = (file) => {
		const inside = appLayout?.inside(layout.relative(file))
		return (
			inside !== undefined &&
			inside.includes("/") &&
			!inside.startsWith("test/") &&
			/^[a-z][^/]*$/.test(path.basename(file)) &&
			!/^index\./.test(path.basename(file)) &&
			!isTest(file) &&
			!file.endsWith(".d.ts")
		)
	}
	const isFrontendNamespace = (file) =>
		(isFrontendNamespaceModule(file) || isAppModule(file)) && !isNamedForExport(file) && !isViewModule(file)
	const { checker } = program
	const sources = program
		.getSourceFileNames()
		.filter((file) => !file.endsWith(".d.ts") && !slash(file).includes("/node_modules/") && layout.isSource(file))
		.map((file) => program.getSourceFile(file))
	const sourceByPath = new Map(sources.map((source) => [path.resolve(source.fileName), source]))
	// The checks below ask for the symbols of these identifiers many times: ask for them all up front, a file at a time.
	for (const source of sources) checker.prefetchSymbols(source)
	/** The folder of `sourceRoots` that holds a file, as an absolute path, or `undefined`. */
	const packageRootOf = (file) => {
		const folder = rootOf(config.sourceRoots ?? ["src"], layout.relative(file))
		return folder === undefined ? undefined : path.resolve(root, folder)
	}
	/** Context entries in a folder of their own, as `inventory/contract/index.ts`, mapped to their context's name. */
	const contextEntries = contextEntriesOf(root, config.contexts ?? [], config.entryFiles ?? ["index.ts"])
	/** The names a module may read as: its own name, then its folder's and its own, as `InventoryQueries`. */
	const moduleNames = (file) => moduleNamesOf(path.resolve(file), packageRootOf(file))
	const findings = []
	const recorded = new Set()
	function report(source, node, rule, message) {
		const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
		const file = slash(path.relative(root, source.fileName))
		const key = `${file}:${line}:${rule}:${message}`
		if (recorded.has(key)) return
		recorded.add(key)
		findings.push({ file, line, rule, message })
	}
	/** Whether a file of the app holds queries: one of the root's `queries/`, or of a slice's `queries/`. */
	const isQueryFile = ({ area, segments }) =>
		area === "queries" || (appLayout.hasSlices && area === "feature" && segments[1] === "queries")
	/** What each module of the program imports, exports or loads, by the specifier it writes. */
	const specifiersIn = (source) => {
		const specifiers = []
		each(source, (node) => {
			if (
				(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
				node.moduleSpecifier !== undefined &&
				ts.isStringLiteral(node.moduleSpecifier)
			)
				specifiers.push({ node, specifier: node.moduleSpecifier.text })
			else if (
				ts.isCallExpression(node) &&
				node.expression.kind === ts.SyntaxKind.ImportKeyword &&
				node.arguments[0] !== undefined &&
				ts.isStringLiteralLikeNode(node.arguments[0])
			)
				specifiers.push({ node, specifier: node.arguments[0].text })
		})
		return specifiers
	}
	/** The modules of the project a module imports, each where it sits in the app. */
	const appImportsOf = (file) => {
		const source = sourceByPath.get(path.resolve(file))
		if (source === undefined) return []
		return specifiersIn(source).flatMap(({ specifier }) => {
			const target = resolvedFile(specifier, file)
			const to = target === undefined ? undefined : appLayout.areaOf(layout.relative(target))
			return to === undefined ? [] : [{ target, to }]
		})
	}
	/**
	 * The modules from a module of `components/` or the root's `presentation/` to the first slice it reaches through these
	 * two, by their paths in the app, or `undefined` when it reaches none.
	 */
	const sliceSteps = new Map()
	const pathToSlice = (file) => {
		const key = path.resolve(file)
		if (!sliceSteps.has(key)) sliceSteps.set(key, findSlice(file))
		return sliceSteps.get(key)
	}
	const findSlice = (file) => {
		const seen = new Set([path.resolve(file)])
		const queue = [{ file, steps: [] }]
		for (const { file: current, steps } of queue)
			for (const { target, to } of appImportsOf(current)) {
				if (to.area === "feature") return [...steps, to.path]
				if ((to.area !== "components" && to.area !== "presentation") || seen.has(path.resolve(target))) continue
				seen.add(path.resolve(target))
				queue.push({ file: target, steps: [...steps, to.path] })
			}
		return undefined
	}
	/** Whether a file sits in `components/ui/`, which holds the styled components that know nothing of the app. */
	const isStyled = (place) => place?.area === "components" && place.segments[1] === "ui" && place.segments.length > 2
	/**
	 * What an app laid out in slices refuses of an import from `from` to `to`, or `undefined`: the rule and why. The
	 * usual direction is domain/, then slices, then components/, then pages, then App.ts. `to` is `undefined` for a module
	 * of the project outside the app.
	 */
	const sliceImportProblem = (from, to, target, specifier) => {
		if (isStyled(from) && !isStyled(to) && to?.area !== "kit")
			return {
				rule: "styled-import",
				message: `components/ui/ holds the styled components that know nothing of the app, so it imports packages, kit/ and other modules of components/ui/ only, never ${specifier}. Take what it needs as an argument, or move the module up to components/.`,
			}
		if (from.area === "kit" && to?.area !== "kit")
			return {
				rule: "kit-import",
				message: `kit/ holds what knows nothing of the app, so it imports packages and other kit/ modules only, never ${specifier}. Take what it needs as an argument, or move the module to components/ui/ when it only needs styled components, or to components/.`,
			}
		if (to === undefined) return undefined
		if (to.area === "root" && /^App\.[cm]?tsx?$/.test(to.path) && from.area !== "root")
			return {
				rule: "app-import",
				message: `Only the files at the root import App.ts, so ${specifier} stays out of this module. Move what both use into the module of the type it is about.`,
			}
		if (appLayout.pureFolders.has(from.area) && to.area !== "domain" && !appLayout.pureFolders.has(to.area))
			return {
				rule: "pure-folder-import",
				message: `${from.area}/ holds no app code, so it imports packages, domain/ and ${[...appLayout.pureFolders].map((folder) => `${folder}/`).join(", ")} only, never ${specifier}.`,
			}
		if (
			from.area === "server" &&
			(to.area === "components" || to.area === "kit" || (to.area === "feature" && to.segments[1] !== "services"))
		)
			return {
				rule: "server-import",
				message: `server/ imports domain/ and the services of slices, never what runs in the browser, as ${specifier}.`,
			}
		if (from.area === "feature" && (to.area === "components" || to.area === "presentation")) {
			const steps = pathToSlice(target)
			if (steps !== undefined)
				return {
					rule: "slice-component-import",
					message: `A slice uses only what of ${to.area}/ uses no slice, and ${to.path} reaches ${steps.join(", then ")}. Move ${to.path} to the slice it is about, or give it what it reads from the slice as a prop.`,
				}
		}
		return undefined
	}
	/**
	 * Checks a module of the Effect UI app against its layout: which folder may import which, what a page module makes,
	 * and where a Query is defined. docs/NAMING.md, Lay out an Effect UI app, states the rules. Type-only imports count:
	 * a type of a page or of another feature's component ties the importer to it all the same.
	 */
	function auditAppLayout(source, file) {
		const from = appLayout.areaOf(layout.relative(file))
		if (from === undefined || from.area === "test") return
		const guide = "See docs/NAMING.md, Lay out an Effect UI app."
		const isApp = from.area === "root" && /^App\.[cm]?tsx?$/.test(from.path)
		for (const { node, specifier } of specifiersIn(source)) {
			const target = resolvedFile(specifier, file)
			if (target === undefined || !sourceByPath.has(path.resolve(target))) continue
			const to = appLayout.areaOf(layout.relative(target))
			const problem = appLayout.hasSlices ? sliceImportProblem(from, to, target, specifier) : undefined
			if (problem !== undefined) report(source, node, problem.rule, `${problem.message} ${guide}`)
			if (to === undefined || isTest(target)) continue
			if (appLayout.hasSlices && isApp && ts.isCallExpression(node) && to.area !== "pages")
				report(
					source,
					node,
					"route-page",
					`App.ts loads the screen of a route from pages/, never from ${to.path}. Give the screen a page of its own in the folder its address names, which draws what it shares with other screens. ${guide}`
				)
			if (from.area === "domain" && to.area !== "domain")
				report(
					source,
					node,
					"domain-import",
					`domain/ holds the Schemas, pure functions and Query tags every feature shares, so it imports packages and other domain modules only, never ${specifier}. ${guide}`
				)
			else if (
				isQueryFile(from) &&
				(to.area === "components" ||
					(to.area === "feature" && to.segments[1] === "components") ||
					uiModuleOf(target) !== undefined)
			)
				report(
					source,
					node,
					"query-import",
					`A query imports domain/, routes.ts, services and the pure modules of features, never a module drawn with h, as ${specifier}. Pages and components import queries, not the other way round. ${guide}`
				)
			// In an app laid out in slices, what only one page uses sits beside it, so a page reads its own folder.
			const isBesidePage =
				appLayout.hasSlices &&
				from.area === "pages" &&
				path.dirname(from.path) === path.dirname(to.path) &&
				!/Page\.[cm]?tsx?$/.test(to.path)
			if (to.area === "pages" && !isApp && !isBesidePage)
				report(
					source,
					node,
					"page-import",
					from.area === "pages"
						? `A page never imports another page, as ${specifier}. Move what both use into the feature that owns it or into components/. ${guide}`
						: `Only App.ts imports pages, so ${specifier} stays out of this module. Link to a page through routes.ts instead. ${guide}`
				)
			// Slices import each other, and components/ puts several together, so neither rule holds between them.
			if (
				!appLayout.hasSlices &&
				(from.area === "components" ||
					(from.area === "feature" && to.feature !== from.feature && !appLayout.featuresShareComponents)) &&
				to.area === "feature" &&
				to.segments[1] === "components"
			)
				report(
					source,
					node,
					"feature-components-import",
					from.area === "components"
						? `components/ holds what several features share, so it never imports a feature's components, as ${specifier}. Move that component to components/ too, or let a page put the two together. ${guide}`
						: `${from.feature}/ never imports another feature's components, as ${specifier}. Move a component two features use to components/, or let a page put the two features' components together. ${guide}`
				)
		}
		if (from.area === "pages") {
			const module = uiModuleOf(file)
			const page = path.basename(file).replace(/\.[cm]?tsx?$/, "")
			const isPagePart = (name) =>
				name.startsWith(page) && (name.length === page.length || /[A-Z0-9_]/.test(name[page.length]))
			const declarations = new Map()
			for (const statement of source.statements) {
				if (ts.isFunctionDeclaration(statement) && statement.name !== undefined)
					declarations.set(statement.name.text, statement)
				if (ts.isVariableStatement(statement))
					for (const declaration of statement.declarationList.declarations)
						if (ts.isIdentifier(declaration.name)) declarations.set(declaration.name.text, declaration)
			}
			for (const name of module?.components ?? [])
				if (!isPagePart(name))
					report(
						source,
						declarations.get(name) ?? source.statements[0] ?? source,
						"page-module",
						`${name} is a component this page module makes. A page module makes only its page component, ${page}, and ${page}NoDeps without its Layers. Move ${name} to the components/ folder of the feature that uses it, or to components/. ${guide}`
					)
			for (const name of module?.views ?? [])
				report(
					source,
					declarations.get(name) ?? source.statements[0] ?? source,
					"page-module",
					`${name} is a view function this page module declares. A page module makes only its page component, ${page}: move ${name} to the components/ folder of the feature that uses it, or to components/. ${guide}`
				)
		}
		// In an app laid out in slices, a query file holds one query, which it is named for.
		if (!isQueryFile(from) || appLayout.hasSlices)
			for (const node of queryDefinitionsIn(source).slice(isQueryFile(from) ? 1 : 0))
				report(
					source,
					node,
					"query-placement",
					appLayout.hasSlices
						? `Define each Query in a file of its own, in the queries/ of the slice whose type it returns, as parts/queries/GetPart.ts. ${guide}`
						: `Define each Query in queries/, one module per feature, as queries/${from.area === "feature" ? from.feature : "<feature>"}Queries.ts, wherever it is read: pages, components and server rendering all read queries. ${guide}`
				)
	}
	/** Whether a file sits in the root's folder `name`, or in a slice's folder of that name. */
	const isInFolder = (place, name) =>
		place?.area === name || (place?.area === "feature" && place.segments[1] === name)
	/** Whether a module draws: a component, a view, or the parts of one, which read the `h` of Effect UI. */
	const draws = (file, source) =>
		uiModuleOf(file) !== undefined ||
		isPartModule(layout.relative(file)) ||
		specifiersIn(source).some(({ specifier }) => /^(?:@effect\/ui|effect\/ui)\/html$/.test(specifier))
	/** Whether an import or a re-export brings types only, so nothing of the module it names runs. */
	const isTypeOnly = (node) => {
		if (ts.isCallExpression(node)) return false
		const text = node.getText()
		if (/^(?:import|export)\s+type\b(?!\s*,|\s+from\b)/.test(text)) return true
		const names = /^(?:import|export)\s*\{([^}]*)\}/.exec(text)?.[1]
		return (
			names !== undefined &&
			names
				.split(",")
				.map((name) => name.trim())
				.filter((name) => name !== "")
				.every((name) => name.startsWith("type "))
		)
	}
	/**
	 * Checks what an app laid out in slices keeps in `presentation/`, of a slice or of the root: what screens say and
	 * keep, such as labels, forms and notices, for more than one of them. It draws nothing and defines no Command, and it
	 * needs nothing that draws, `kit/` aside. A module of a `components/` that draws nothing serves the components beside
	 * it, so what another folder uses goes there, or to `domain/` when it is pure and only about the data.
	 */
	function auditPresentation() {
		const guide = "See docs/NAMING.md, Lay out an Effect UI app in slices."
		for (const source of sources) {
			const file = path.resolve(source.fileName)
			if (isTest(file)) continue
			const from = appLayout.areaOf(layout.relative(file))
			if (from === undefined || from.area === "test") continue
			const isPresentation = isInFolder(from, "presentation")
			if (isPresentation) {
				if (draws(file, source))
					report(
						source,
						source.statements[0] ?? source,
						"presentation-module",
						`presentation/ holds what screens say and keep, and draws nothing. Move what draws with h to components/. ${guide}`
					)
				each(source, (node) => {
					if (
						ts.isPropertyAccessExpression(node) &&
						/^(?:\w+\.)?Command\.(?:make|Service)$/.test(node.getText())
					)
						report(
							source,
							node,
							"presentation-module",
							`presentation/ runs nothing, so it defines no Command. Put the Command in a file of its own beside the component that runs it. ${guide}`
						)
				})
			}
			for (const { node, specifier } of specifiersIn(source)) {
				const target = resolvedFile(specifier, file)
				const targetSource = target === undefined ? undefined : sourceByPath.get(path.resolve(target))
				if (targetSource === undefined || isTest(target)) continue
				const to = appLayout.areaOf(layout.relative(target))
				const isOther = path.dirname(path.resolve(target)) !== path.dirname(file)
				if (isPresentation && isInFolder(to, "components") && !isStyled(to) && !isTypeOnly(node))
					report(
						source,
						node,
						"presentation-import",
						`presentation/ serves components, so it takes types only from a components/ other than components/ui/, never ${specifier}. ${guide}`
					)
				else if (
					isInFolder(to, "components") &&
					!isStyled(to) &&
					isOther &&
					/^[a-z]/.test(path.basename(target)) &&
					!draws(target, targetSource)
				)
					report(
						source,
						node,
						"component-logic",
						`${to.path} draws nothing, so it serves only the components beside it. Move it to ${to.area === "feature" ? `${to.featureRoot}/` : ""}presentation/, or to domain/ when it is pure and about the data alone. ${guide}`
					)
			}
		}
	}
	/** Whether a call gives an element classes: `.class(…)`, `.attr("class", …)` or `.attrs({ class: … })`. */
	const setsClass = (node) => {
		if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return false
		const method = node.expression.name.text
		const first = node.arguments[0]
		if (method === "class") return true
		if (first === undefined) return false
		if (method === "attr") return ts.isStringLiteralLikeNode(first) && first.text === "class"
		return (
			method === "attrs" &&
			ts.isObjectLiteralExpression(first) &&
			first.properties.some((property) => /^["']?class["']?$/.test(property.name?.getText() ?? ""))
		)
	}
	/**
	 * Checks that `kit/` of an app laid out in slices holds nothing with a look: a module that puts classes on an
	 * element belongs in `components/ui/`.
	 */
	function auditKit() {
		for (const source of sources) {
			const file = path.resolve(source.fileName)
			if (isTest(file) || appLayout.areaOf(layout.relative(file))?.area !== "kit") continue
			const styled = []
			each(source, (node) => {
				if (setsClass(node)) styled.push(node)
			})
			if (styled.length === 0) continue
			report(
				source,
				styled[0],
				"kit-style",
				`kit/ holds what has no look, and this module sets classes. Move it to components/ui/. See docs/NAMING.md, Lay out an Effect UI app in slices.`
			)
		}
	}
	/**
	 * Checks the folders in each `components/` of an app laid out in slices. A folder there is one component split into
	 * several files, or components that share files only they use, so at least one of its modules is used by its own
	 * folder alone, and its modules reach each other through their imports. Any other folder sorts by topic.
	 */
	function auditComponentFolders() {
		const folders = new Map()
		const importsOf = new Map()
		for (const source of sources) {
			const file = path.resolve(source.fileName)
			if (isTest(file)) continue
			importsOf.set(
				file,
				appImportsOf(file).map(({ target }) => path.resolve(target))
			)
			const from = appLayout.areaOf(layout.relative(file))
			const isComponents = isInFolder(from, "components")
			if (!isComponents || path.basename(path.dirname(file)) === "components") continue
			// components/ui/ itself is flat and sorts by what it knows, not by topic. A folder inside it is checked.
			if (isStyled(from) && from.segments.length === 3) continue
			folders.set(path.dirname(file), [...(folders.get(path.dirname(file)) ?? []), source])
		}
		const usersOf = new Map()
		for (const [file, targets] of importsOf)
			for (const target of targets) usersOf.set(target, [...(usersOf.get(target) ?? []), file])
		for (const [folder, members] of folders) {
			const files = members.map((source) => path.resolve(source.fileName))
			const isPrivate = (file) =>
				usersOf.has(file) && usersOf.get(file).every((user) => path.dirname(user) === folder)
			const reached = new Set([files[0]])
			for (const file of reached)
				for (const other of [...importsOf.get(file), ...(usersOf.get(file) ?? [])])
					if (files.includes(other)) reached.add(other)
			if (files.some(isPrivate) && reached.size === files.length) continue
			const first = members.toSorted((one, other) => one.fileName.localeCompare(other.fileName))[0]
			report(
				first,
				first.statements[0] ?? first,
				"component-folder",
				`${slash(path.relative(root, folder))}/ sorts components by topic. A folder in components/ is one component split into several files, or components that share files only they use. Move its files up into components/, or to the slice each is about. See docs/NAMING.md, Lay out an Effect UI app in slices.`
			)
		}
	}
	if (appLayout?.hasSlices) {
		auditComponentFolders()
		auditPresentation()
		auditKit()
	}
	const plugins = extensions.map((extension) =>
		extension({ root, config, layout, program, checker, parsed, sources, sourceByPath, report })
	)
	const anyPlugin = (hook, file) => plugins.some((plugin) => plugin[hook]?.(file) === true)
	/** Domain and presentation modules in frontend slices, and the files an extension marks, hold no runtime code. */
	const isPure = (file) =>
		!isTest(file) &&
		((isFeature(file) && (/\/(domain|presentation)\//.test(slash(file)) || anyPlugin("isPure", file))) ||
			layout.isSharedKernel(file))
	/** A domain concept module: one in a `domain/` folder, or any module of the shared kernel but its entry. */
	const isConcept = (file) =>
		isConceptModule(file) ||
		(appLayout?.hasSlices === true &&
			!isTest(file) &&
			!isPackageEntry(file) &&
			appLayout.areaOf(layout.relative(file))?.area === "domain") ||
		(layout.isSharedKernel(file) && !isTest(file) && !isPackageEntry(file))
	const graph = new Map()
	const impure = new Map()
	/** Lib modules some file imports as a namespace, so their exports are read as `Money.format`. */
	const namespaceModules = new Set(
		sources.flatMap((source) =>
			source.statements.flatMap((statement) => {
				if (
					!ts.isImportDeclaration(statement) ||
					!statement.importClause?.namedBindings ||
					!ts.isNamespaceImport(statement.importClause.namedBindings) ||
					!ts.isStringLiteral(statement.moduleSpecifier)
				)
					return []
				const target = resolvedFile(statement.moduleSpecifier.text, source.fileName)
				return target === undefined ? [] : [path.resolve(target)]
			})
		)
	)
	/**
	 * The declarations of every service's interface, the `Shape` in `Context.Service<Service, Shape>()`, declared in the
	 * service's own module. A service whose value is data declared elsewhere adds nothing: a function may take that data.
	 */
	const serviceInterfaces = new Set(
		sources
			.flatMap((source) =>
				source.statements.flatMap((statement) => {
					if (!ts.isClassDeclaration(statement)) return []
					return (statement.heritageClauses ?? []).flatMap((clause) =>
						clause.types.flatMap((heritage) => {
							let call = heritage.expression
							while (ts.isCallExpression(call) && ts.isCallExpression(call.expression))
								call = call.expression
							if (
								!ts.isCallExpression(call) ||
								!ts.isPropertyAccessExpression(call.expression) ||
								call.expression.getText(source) !== "Context.Service" ||
								call.typeArguments?.length !== 2
							)
								return []
							const shape = checker.getTypeFromTypeNode(call.typeArguments[1])
							return ts
								.declarationsOf(shape.getAliasSymbol() ?? shape.getSymbol())
								.filter((declaration) => declaration.getSourceFile() === source)
						})
					)
				})
			)
			.filter(
				(declaration) =>
					ts.isInterfaceDeclaration(declaration) ||
					ts.isTypeAliasDeclaration(declaration) ||
					ts.isTypeLiteralNode(declaration)
			)
	)
	/** Whether the interface does things, through a call signature or a function member, rather than hold data. */
	const isCapability = (declaration) =>
		ts.isInterfaceDeclaration(declaration) &&
		declaration.members.some(
			(member) =>
				ts.isMethodSignatureDeclaration(member) ||
				ts.isCallSignatureDeclaration(member) ||
				(ts.isPropertySignatureDeclaration(member) &&
					member.type !== undefined &&
					ts.isFunctionTypeNode(member.type))
		)
	const declarationsOf = (type) => [type.getAliasSymbol(), type.getSymbol()].flatMap(ts.declarationsOf)
	/**
	 * Adds a service's interface, and every interface with methods it extends, such as the `Statement.Constructor` that
	 * `SqlClient` extends: a parameter of that type takes the service all the same.
	 */
	function addService(declaration) {
		if (serviceInterfaces.has(declaration) && !ts.isTypeAliasDeclaration(declaration)) return
		serviceInterfaces.add(declaration)
		if (ts.isTypeAliasDeclaration(declaration))
			// A shape named by an alias of a shared interface, such as `type Shape = AdminList.Store<…>`.
			for (const target of declarationsOf(checker.getTypeAtLocation(declaration.type)))
				if (isCapability(target)) addService(target)
		if (ts.isInterfaceDeclaration(declaration))
			for (const clause of declaration.heritageClauses ?? [])
				// TypeScript 7 parses an interface's bases as type references, a class's as expressions.
				for (const base of clause.types)
					for (const target of declarationsOf(
						checker.getTypeAtLocation(ts.isTypeReferenceNode(base) ? base : base.expression)
					))
						if (isCapability(target)) addService(target)
	}
	for (const declaration of [...serviceInterfaces]) addService(declaration)
	/**
	 * The services of libraries the app reaches, such as `SqlClient.SqlClient`, declared as a
	 * `Context.Service<Identifier, Shape>` constant beside their interface.
	 */
	const seen = new Set()
	for (const source of sources)
		each(source, (node) => {
			if (!ts.isIdentifier(node)) return
			let symbol = checker.getSymbolAtLocation(node)
			if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol)
			const declaration = ts.valueDeclarationOf(symbol)
			if (!declaration || seen.has(declaration) || !ts.isVariableDeclaration(declaration)) return
			seen.add(declaration)
			if (!declaration.getSourceFile().isDeclarationFile) return
			const type = checker.getTypeOfSymbolAtLocation(symbol, node)
			const serviceType = type.getSymbol()
			if (
				serviceType?.name !== "Service" ||
				!ts
					.declarationsOf(serviceType)
					.some((service) => /[\\/]effect[\\/].*Context\.d\.ts$/.test(service.getSourceFile().fileName))
			)
				return
			const shape = checker.getTypeArguments(type)[1]
			if (shape) for (const target of declarationsOf(shape)) if (isCapability(target)) addService(target)
		})
	for (const source of sources) {
		const file = path.resolve(source.fileName)
		const rel = slash(path.relative(root, file))
		if (!isTest(file))
			for (const statement of source.statements) {
				const declarations = ts.isFunctionDeclaration(statement)
					? [statement]
					: ts.isVariableStatement(statement)
						? statement.declarationList.declarations
						: []
				for (const declaration of declarations) {
					const symbol = name(declaration.name)
					if (!symbol || predicateName.test(symbol) || /^[A-Z]/.test(symbol)) continue
					const signature = functionSignature(checker, declaration)
					if (signature && isBooleanType(checker.getReturnTypeOfSignature(signature)))
						report(
							source,
							declaration,
							"predicate-names",
							`${symbol} returns a boolean, so its name starts with is, has, or can, such as is${symbol[0].toUpperCase()}${symbol.slice(1)}. A function that changes something returns a named status instead.`
						)
				}
			}
		// Type-only imports count too: a kernel type that names a context's type ties every context to that one.
		if (layout.isSharedKernel(file))
			for (const statement of source.statements) {
				if (
					(!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) ||
					!statement.moduleSpecifier ||
					!ts.isStringLiteral(statement.moduleSpecifier)
				)
					continue
				const specifier = statement.moduleSpecifier.text
				const target = resolvedFile(specifier, file)
				if (target && sourceByPath.has(path.resolve(target)) && !layout.isSharedKernel(target))
					report(
						source,
						statement,
						"kernel-import",
						`The shared kernel imports only itself and packages, never ${specifier}. Every context builds on the kernel, so a kernel module that reads a context would tie every context to it. See docs/architecture/CONTEXTS.md#share-a-kernel.`
					)
			}
		if (appLayout !== undefined && !isTest(file)) auditAppLayout(source, file)
		const pure = isPure(file)
		const edges = []
		const reasons = []
		for (const item of imports(source)) {
			if (item.specifier === undefined) {
				if (pure)
					report(source, item.node, "pure-import", "Pure modules cannot load a computed dynamic module path.")
				continue
			}
			const target = resolvedFile(item.specifier, file)
			if (target) {
				const targetSlice = layout.sliceOf(target)
				const targetRelative = slash(path.relative(root, target))
				if (
					targetSlice &&
					targetSlice !== layout.sliceOf(file) &&
					!layout.isAppRoot(file) &&
					!isPublicEntry(layout, targetSlice, targetRelative, sourceByPath.get(path.resolve(target)))
				)
					report(
						source,
						item.node,
						"public-slice-import",
						`Import ${targetSlice}'s public entry instead of ${item.specifier}; path aliases and dynamic imports obey the same boundary.`
					)
			}
			if (target && sourceByPath.has(path.resolve(target))) {
				const selected = new Set()
				if (ts.isImportDeclaration(item.node)) {
					const bindings = item.node.importClause?.namedBindings
					if (!item.node.importClause) selected.add(target)
					if (item.node.importClause?.name) selected.add(origin(checker, item.node.importClause.name)?.file)
					if (bindings && ts.isNamedImports(bindings)) {
						for (const element of bindings.elements)
							if (!element.isTypeOnly) selected.add(origin(checker, element.name)?.file)
					} else if (bindings && ts.isNamespaceImport(bindings))
						each(source, (node) => {
							if (
								(ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
								ts.isIdentifier(node.expression) &&
								checker.getSymbolAtLocation(node.expression) ===
									checker.getSymbolAtLocation(bindings.name)
							)
								selected.add(
									origin(checker, ts.isElementAccessExpression(node) ? node.argumentExpression : node)
										?.file
								)
						})
				} else if (
					ts.isExportDeclaration(item.node) &&
					item.node.exportClause &&
					ts.isNamedExports(item.node.exportClause)
				) {
					for (const element of item.node.exportClause.elements)
						if (!element.isTypeOnly) selected.add(origin(checker, element.name)?.file)
				} else selected.add(target)
				for (const ownedFile of selected)
					if (ownedFile && sourceByPath.has(path.resolve(ownedFile)))
						edges.push({ ...item, target: path.resolve(ownedFile) })
			}
			if (isRuntimeModule(item.specifier)) reasons.push({ node: item.node, message: item.specifier })
			if (/^effect\/(?:unstable\/)?reactivity(?:\/|$)/.test(item.specifier)) {
				const bindings = ts.isImportDeclaration(item.node) ? item.node.importClause?.namedBindings : undefined
				if (
					/\/(Atom|AtomHttpApi|AtomRegistry|AtomRpc|Hydration|Reactivity)(?:\.|$)/.test(item.specifier) ||
					(bindings &&
						ts.isNamedImports(bindings) &&
						bindings.elements.some(
							(element) =>
								!element.isTypeOnly &&
								reactivityModules.test(name(element.propertyName ?? element.name))
						))
				)
					reasons.push({ node: item.node, message: `HTTP reactivity module ${item.specifier}` })
			}
			if (pure && target && plugins.some((plugin) => plugin.isRuntimeOwned?.(path.resolve(target)) === true))
				report(source, item.node, "pure-import", `Pure module imports runtime-owned ${item.specifier}.`)
		}
		graph.set(file, edges)
		const presentation =
			isFeature(file) && !isTest(file) && /\/presentation\/[^/]+\.ts$/.test(rel) && !isViewModule(file)
		const libNamespace = !isTest(file) && layout.isSharedLibrary(rel) && namespaceModules.has(file)
		const conceptModule = isConcept(file)
		const frontendModule = !presentation && isFrontendNamespace(file)
		if (conceptModule) {
			// A domain module earns its namespace with members or operations. One schema, class or error alone, such as
			// `OrderNotFoundError.ts` or `OrderId.ts`, belongs in the module of its concept: `Order.NotFoundError`, `Order.Id`.
			const exported = source.statements.filter(isExported)
			const names = new Set(
				exported.flatMap((statement) =>
					ts.isVariableStatement(statement)
						? statement.declarationList.declarations.map((declaration) => name(declaration.name))
						: [name(statement.name)]
				)
			)
			const [only] = exported
			const isFunction =
				only !== undefined &&
				(ts.isFunctionDeclaration(only) ||
					(ts.isVariableStatement(only) &&
						only.declarationList.declarations.some((declaration) =>
							functionSignature(checker, declaration)
						)))
			if (names.size === 1 && only !== undefined && !isFunction)
				report(
					source,
					only,
					"narrow-module",
					`${[...names][0]} is the only export of ${path.basename(file)}. Put it in the module of the concept it belongs to, such as Order.NotFoundError or Order.Id, and keep a module for a concept with members or operations. See docs/NAMING.md#domain-concept-modules.`
				)
		}
		if (presentation || libNamespace || conceptModule || frontendModule) {
			// A module reads as its file's name, or as its folder's and file's names, so an export repeats either.
			const wordLists = [path.basename(file, ".ts"), ...moduleNames(file)].map(moduleWords)
			for (const statement of source.statements) {
				const declarations = ts.isVariableStatement(statement)
					? statement.declarationList.declarations
					: ts.isFunctionDeclaration(statement) ||
						  ts.isClassDeclaration(statement) ||
						  ts.isTypeAliasDeclaration(statement) ||
						  ts.isInterfaceDeclaration(statement)
						? [statement]
						: []
				for (const declaration of declarations) {
					const symbol = name(declaration.name)
					if (!symbol) continue
					const words = wordLists.find(
						(words) =>
							repeatsModule(symbol, words) ||
							((conceptModule || presentation || frontendModule) &&
								[...verbs].some((verb) => symbol === `${verb}${words.join("")}`))
					)
					if (words !== undefined)
						report(
							source,
							declaration,
							"module-prefix",
							`${symbol} repeats its module name (${words.join("")}); consumers read it through the namespace, so drop the prefix.`
						)
				}
			}
		}
		// A namespace takes its module's own name, and its folder's name in front only when another import of the file
		// reads as the same name. `namespaces` holds the file's namespace imports and `export * as` lines of project
		// modules, and the imports by name this check turns into namespaces, and `bound` the names its other imports bind.
		const namespaces = []
		const bound = []
		for (const statement of source.statements) {
			if (
				(!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) ||
				!statement.moduleSpecifier ||
				!ts.isStringLiteral(statement.moduleSpecifier)
			)
				continue
			const specifier = statement.moduleSpecifier.text
			const target = resolvedFile(specifier, file)
			const resolved = target === undefined ? undefined : path.resolve(target)
			const isModule = resolved !== undefined && sourceByPath.has(resolved) && !isViewModule(resolved)
			const names = isModule
				? namespaceNamesOf(specifier, resolved, packageRootOf(resolved), contextEntries)
				: undefined
			if (ts.isImportDeclaration(statement)) {
				const clause = statement.importClause
				const bindings = clause?.namedBindings
				if (clause?.name) bound.push({ statement, name: clause.name.text })
				if (bindings !== undefined && ts.isNamespaceImport(bindings) && names !== undefined)
					namespaces.push({ statement, kind: "import", alias: bindings.name.text, names })
				else if (names !== undefined && (isConcept(resolved) || isFrontendNamespace(resolved)))
					namespaces.push({ statement, kind: "import", alias: undefined, names })
				else if (bindings !== undefined && ts.isNamespaceImport(bindings))
					bound.push({ statement, name: bindings.name.text })
				else if (bindings !== undefined)
					for (const element of bindings.elements) bound.push({ statement, name: element.name.text })
			} else if (
				statement.exportClause !== undefined &&
				ts.isNamespaceExport(statement.exportClause) &&
				names !== undefined
			)
				namespaces.push({ statement, kind: "export", alias: name(statement.exportClause.name), names })
		}
		/** The names the file's other imports, or its other `export * as` lines, read as. */
		const othersOf = (statement, kind) => [
			...namespaces
				.filter((other) => other.statement !== statement && other.kind === kind)
				.map((other) => other.names.own),
			...(kind === "import"
				? bound.filter((other) => other.statement !== statement).map((other) => other.name)
				: []),
		]
		for (const statement of source.statements) {
			if (
				(!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) ||
				!statement.moduleSpecifier ||
				!ts.isStringLiteral(statement.moduleSpecifier)
			)
				continue
			const target = resolvedFile(statement.moduleSpecifier.text, file)
			if (target === undefined) continue
			const resolved = path.resolve(target)
			const concept = isConcept(resolved)
			const frontendNamespace = isFrontendNamespace(resolved)
			if (!concept && !frontendNamespace) continue
			const moduleBase = path.basename(target, ".ts")
			const kind = ts.isImportDeclaration(statement) ? "import" : "export"
			const alias = namespaceIn(
				namespaceNamesOf(statement.moduleSpecifier.text, resolved, packageRootOf(resolved), contextEntries),
				othersOf(statement, kind)
			)
			const fix = `${kind} * as ${alias} from "${statement.moduleSpecifier.text}"`
			const namespace = namespaces.find((each) => each.statement === statement && each.alias !== undefined)
			if (namespace === undefined)
				report(
					source,
					statement,
					"concept-namespace",
					`Read the ${moduleBase} ${concept ? "concept" : "module"} through its namespace: ${fix}, then ${alias}.member.`
				)
			else if (namespace.alias !== alias)
				report(
					source,
					statement,
					"concept-namespace",
					alias !== namespace.names.own
						? `Another ${kind} of this file reads as ${namespace.names.own}, so this one takes its folder's name too: ${fix}.`
						: namespace.alias === namespace.names.qualified
							? `No other ${kind} of this file reads as ${alias}, so the folder's name adds nothing: ${fix}.`
							: `A namespace takes its module's name: ${fix}.`
				)
		}
		if (isPackageEntry(rel))
			for (const statement of source.statements)
				if (
					!ts.isExportDeclaration(statement) ||
					statement.exportClause === undefined ||
					!ts.isNamespaceExport(statement.exportClause)
				)
					report(
						source,
						statement,
						"concept-namespace",
						'A package entry only re-exports modules as namespaces: export * as Concept from "…".'
					)
		each(source, (node) => {
			if (ts.isIdentifier(node) && browserNames.has(node.text)) {
				const symbol = checker.getSymbolAtLocation(node)
				if (
					!symbol ||
					ts
						.declarationsOf(symbol)
						.some(
							(declaration) =>
								declaration.getSourceFile().isDeclarationFile &&
								/lib\.(dom|webworker)\./.test(declaration.getSourceFile().fileName)
						)
				)
					reasons.push({ node, message: `browser global ${node.text}` })
			}
			if (ts.isParameterDeclaration(node) && node.type && !isTest(file)) {
				const declarations = declarationsOf(checker.getTypeFromTypeNode(node.type))
				if (declarations.some((declaration) => serviceInterfaces.has(declaration)))
					report(
						source,
						node,
						"service-parameter",
						`${node.name.getText(source)} takes the service ${node.type.getText(source)} as an argument. Yield the service inside the function, so its type names the requirement and the caller provides it once. See docs/architecture/NAMING.md#services.`
					)
			}
			if (
				ts.isPropertyAccessExpression(node) &&
				node.name.text === "make" &&
				schemaClass(checker, node.expression)?.isError
			) {
				const error = node.expression.getText(source)
				report(
					source,
					node,
					"error-construction",
					`Build the error ${error} with new ${error}(…), wherever it goes: yield*, Effect.fail, Effect.mapError or any other place. See docs/architecture/SCHEMA.md#errors.`
				)
			}
			if (
				ts.isCallExpression(node) &&
				!isTest(file) &&
				codecBuilders.has(node.expression.getText(source)) &&
				node.arguments[0] !== undefined
			) {
				const owned = origin(checker, node.arguments[0])
				if (owned && isConcept(owned.file) && path.resolve(owned.file) !== file)
					report(
						source,
						node,
						"codec-placement",
						`${node.expression.getText(source)}(${node.arguments[0].getText(source)}) builds a codec of a domain concept outside its module. Declare it in ${path.basename(owned.file)}, beside the schema, such as \`export const Json = Schema.toCodecJson(Order)\`, and use it as Order.Json. See docs/architecture/SCHEMA.md#wiring.`
					)
			}
			if (ts.isNewExpression(node) && schemaClass(checker, node.expression)?.isError === false) {
				const schema = node.expression.getText(source)
				report(
					source,
					node,
					"error-construction",
					`Build ${schema} with ${schema}.make(…). Only an error is built with new, so it can be yielded. See docs/architecture/SCHEMA.md#errors.`
				)
			}
			if (!ts.isCallExpression(node)) return
			const owned = origin(checker, node.expression)
			if (!owned) return
			const atom = /\/(?:reactivity\/)?Atom\.[^/]+$/.test(owned.file) || /\/Atom\//.test(owned.file)
			if (atom && atomCreators.has(owned.name)) reasons.push({ node, message: `Atom.${owned.name}` })
			if (/\/Effect\.[^/]+$/.test(owned.file) && owned.name.startsWith("run"))
				reasons.push({ node, message: `Effect.${owned.name}` })
		})
		for (const plugin of plugins) plugin.visit?.(source, file, (node, message) => reasons.push({ node, message }))
		impure.set(file, reasons)
		if (pure)
			for (const reason of reasons)
				report(source, reason.node, "pure-execution", `Pure module depends on ${reason.message}.`)
	}
	function impurity(file, visiting = new Set()) {
		if (visiting.has(file) || anyPlugin("isTransparent", file)) return undefined
		visiting.add(file)
		const direct = impure.get(file)?.[0]
		if (direct) return `${slash(path.relative(root, file))}: ${direct.message}`
		for (const edge of graph.get(file) ?? []) {
			const reason = impurity(edge.target, visiting)
			if (reason) return reason
		}
		return undefined
	}
	for (const source of sources) {
		const file = path.resolve(source.fileName)
		if (!isPure(file)) continue
		for (const edge of graph.get(file) ?? []) {
			const reason = impurity(edge.target)
			if (reason)
				report(source, edge.node, "transitive-purity", `Value import ${edge.specifier} reaches ${reason}.`)
		}
	}
	for (const plugin of plugins) plugin.finish?.()
	const owned = sources.filter((source) => !layout.isVendored(source.fileName))
	auditOptionality(checker, owned, report)
	if (effectUi) auditViewNames(checker, owned, report)
	return findings
}
