/**
 * Fail on file and script names that docs/NAMING.md rules out: kebab-case or snake_case files and folders, component
 * files that are not PascalCase, `index.ts` files that are not entries, vague or repeated module names, context modules
 * named `*Layer` or `*Live`, words the glossary retires as whole words, tests with no module of their name beside them,
 * hook folders outside the shared hooks folder, component files not named for their export, command-line scripts
 * whose package script name does not match the file, and camelCase files that repeat their folder's name or take it
 * whole. In an Effect UI app, it also fails what its layout rules out: a file or folder its root doesn't list, a module
 * drawn with `h` that is not PascalCase, not named for its main export or outside the folders that hold them, and a
 * page not named `<Name>Page.ts` or outside the folder its route's path names. `architecture.config.ts` says where the
 * code lives.
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect, FileSystem, Path, Schema } from "effect"
import { loadConfig } from "../config.js"
import { appLayoutOf, hyphenated, pageFolderOf, routePathsIn, sliceFolders } from "../lint/appLayout.js"
import { isEffectUiProject, uiModuleOf, wordsOf } from "../lint/effectUi.js"
import { globMatcher, rootOf, scanGlob } from "../lint/glob.js"
import { fileNameOf, moduleStemOf, qualifiedNameOf, startsWithWords } from "../lint/moduleNames.js"

/** The project's `architecture.config.ts`. */
const layout = await loadConfig()

const frontend = layout.frontend.root
const isExempt = globMatcher(layout.naming.exempt)
/** The modules that hold the parts of one control, which callers read as a namespace. */
const isPartModule = globMatcher(layout.frontend.partModules)
/** A workflow folder: every folder from the frontend root down is PascalCase. */
const workflowFolder =
	frontend === undefined ? /(?!)/ : new RegExp(`^${frontend.replaceAll(".", "\\.")}(/[A-Z][^/]*)+$`)
/**
 * Files that may be named `index`: context and shared kernel entries, page shells, and workflow slice entries.
 *
 * @param {string} file
 */
const isEntry = (file) =>
	[...layout.contexts, ...(layout.sharedKernel === undefined ? [] : [layout.sharedKernel])].some((folder) =>
		layout.entryFiles.some((entry) => file === `${folder}/${entry}`)
	) ||
	(layout.frontend.pages !== undefined && globMatcher([`${layout.frontend.pages}/*/index.{ts,tsx}`])(file)) ||
	(layout.frontend.app !== undefined && globMatcher([`${layout.frontend.app}/**/index.{ts,tsx}`])(file)) ||
	(file.endsWith("/index.ts") && workflowFolder.test(file.slice(0, -"/index.ts".length)))
/** Names that say only what kind of code a file holds. `utils.ts` stays as the shadcn convention for `cn`. */
const vagueNames = new Set([
	"helpers",
	"helper",
	"common",
	"misc",
	"types",
	"schema",
	"schemas",
	"data",
	"constants",
	"util",
	"stuff",
	"shared",
	"platform",
	"api",
	"matching",
	"seo",
	"layer",
	"layers",
])
/** File names every machine, slice, or context repeats on purpose. */
const roleNames = new Set([
	"index",
	"model",
	"message",
	"update",
	"view",
	"command",
	"commands",
	"mutation",
	"form",
	"program",
	"query",
	"subscription",
	"subscriptions",
	"runtime",
	"client",
	"atoms",
	"translations",
	"fixtures",
])
const frameworkFiles = new Set(layout.naming.frameworkFiles)

const Package = Schema.Struct({ scripts: Schema.Record(Schema.String, Schema.String) })
const decodePackage = Schema.decodeUnknownEffect(Schema.fromJsonString(Package))

const outsideWords = layout.naming.outsideWords.map((rule) => ({ term: rule.term, isIn: globMatcher(rule.files) }))
const wireNames = new Set(layout.naming.wireNames)
/** Opt in: the words every component in a `ui/` folder starts with, by folder. */
const componentPrefixes = layout.naming?.componentPrefixes
/** Opt in: the one folder that may group shared hooks. Any other `hooks/` folder fails. */
const sharedHooks = layout.naming?.sharedHooks
const orphanTests = new Set(layout.naming.orphanTests)

/**
 * The words of a name or a phrase, lowercased: `orderLine` is order and line, `order_search_map` three words.
 *
 * @param {string} text
 * @returns {Array<string>}
 */
const words = (text) =>
	text
		.replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replaceAll(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
		.split(/[^A-Za-z0-9]+/)
		.filter((word) => word !== "")
		.map((word) => word.toLowerCase())
/** The runs of words in a source line. A run crosses spaces, as prose does, but not punctuation. URLs and bare HTTP
 *
 * @param {string} line
 * @returns {Array<Array<string>>}
 * field names are left out. */
const lineRuns = (line) =>
	line
		.replaceAll(/https?:\/\/\S+/g, "")
		.split(/[^A-Za-z0-9_$ ]+/)
		.map((run) => run.split(" ").flatMap((token) => (wireNames.has(token) ? [] : words(token))))
/** @param {string} word */
const singular = (word) => word.replace(/s$/, "")
/**
 * Whether `term` appears as whole words, in order, inside `text`. Both hold words already made singular with
 * `singular`, so a plural counts as the word.
 *
 * @param {ReadonlyArray<string>} text
 * @param {ReadonlyArray<string>} term
 */
const containsWords = (text, term) =>
	text.some((_, start) => term.every((word, offset) => text[start + offset] === word))
/** @param {string} file */
const stem = (file) =>
	file
		.split("/")
		.at(-1)
		?.replace(/\.(test\.)?tsx?$/, "") ?? file
/**
 * `importSourceRecords` becomes `import:source-records`: the verb, a colon, then the rest in kebab-case.
 *
 * @param {string} cli
 */
const scriptName = (cli) => {
	const [verb = "", ...rest] = cli.split(/(?=[A-Z])/)
	return rest.length === 0 ? verb : `${verb}:${rest.join("-").toLowerCase()}`
}

/** Glossary terms of more than one word, as lists of words, such as `preventive task`. */
const longTerms = layout.glossary.map((entry) => words(entry.term)).filter((term) => term.length > 1)

/**
 * The name a camelCase file takes once it stops repeating its folder's name, or `undefined` when it doesn't repeat it.
 * `inventory/inventoryQueries.ts` becomes `queries.ts`, and its test `inventoryQueries.test.ts` becomes
 * `queries.test.ts`. A file named exactly like its folder is left to `namedLikeFolder`. A file keeps its name when it
 * starts with a glossary term, when that term starts with the folder's words: `preventive/preventiveTaskForm.ts`
 * names the preventive task. `inside` is the file's path from its source folder.
 *
 * @param {string} inside
 */
const withoutFolderName = (inside) => {
	const segments = inside.split("/")
	const base = segments.at(-1) ?? ""
	const folder = segments.at(-2)
	const module = moduleStemOf(base)
	if (folder === undefined || !/^[a-z]/.test(module) || module === "index") return undefined
	const folderWords = words(folder)
	const fileWords = words(module)
	if (fileWords.length <= folderWords.length || !startsWithWords(fileWords, folderWords)) return undefined
	const namesTerm = (term) =>
		term.length > folderWords.length && startsWithWords(term, folderWords) && startsWithWords(fileWords, term)
	if (longTerms.some(namesTerm)) return undefined
	const rest = fileWords.slice(folderWords.length)
	const renamed = rest.map((word, index) => (index === 0 ? word : `${word[0]?.toUpperCase()}${word.slice(1)}`))
	return `${renamed.join("")}${base.slice(module.length)}`
}

/**
 * Whether a camelCase file takes its folder's whole name, as `rows/rows.ts` and its test `rows/rows.test.ts` do. The
 * folder already names the module, so the file names what it provides, as `queries.ts` for a module of queries.
 *
 * @param {string} file
 */
const isNamedLikeFolder = (file) => {
	const segments = file.split("/")
	const module = moduleStemOf(file)
	return segments.length > 1 && /^[a-z]/.test(module) && module === segments.at(-2)
}

/** The kinds of test Effect UI's testing writes for a component: its scene, its story and its play. */
const componentTestKinds = new Set(["scene", "story", "play"])

/**
 * The module a test covers, by path without extension. `x.test.ts`, `x.scene.test.ts`, `x.story.test.ts` and
 * `x.play.test.ts` cover `x`.
 *
 * @param {string} test The test's path without `.test.ts`.
 */
const testedModule = (test) => {
	const name = test.slice(test.lastIndexOf("/") + 1)
	const kind = name.split(".").at(-1) ?? ""
	return componentTestKinds.has(kind) && name.includes(".") ? test.slice(0, -kind.length - 1) : test
}

/** A name's words in PascalCase, as `StockNameDialog` for `stockNameDialog`. */
const pascal = (name) =>
	wordsOf(name)
		.map((word) => `${word[0]?.toUpperCase()}${word.slice(1)}`)
		.join("")

/** A file's name without its extension, as `PartPage` for `PartPage.ts`. */
const baseOf = (file) => (file.split("/").at(-1) ?? "").replace(/\.[cm]?[jt]sx?$/, "")

const program = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const files = layout.sourceRoots
		.flatMap((root) => scanGlob(`${root}/**/*.{ts,tsx}`, process.cwd()))
		.map((file) => file.replaceAll("\\", "/"))
		.filter((file) => !isExempt(file))
		.sort()
	if (files.length === 0)
		return yield* Effect.fail("Found no source files; the check would pass without checking anything")
	/** @type {Array<string>} */
	const problems = []
	const isEffectUi = isEffectUiProject(process.cwd(), layout.frontend)
	/** The Effect UI app `frontend.app` names, whose layout docs/NAMING.md, Lay out an Effect UI app, states. */
	const appLayout = appLayoutOf(layout.frontend, isEffectUi)
	/**
	 * The module drawn with `h` that `module`, one of `files` in the Effect UI app, is: a component or a view module.
	 * `undefined` for any other module, a test, and every module outside the app.
	 */
	const uiModuleIn = (module) =>
		Effect.gen(function* () {
			if (
				appLayout?.inside(module) === undefined ||
				!files.includes(module) ||
				isPartModule(module) ||
				/\.test\.[cm]?[jt]sx?$/.test(module)
			)
				return undefined
			return uiModuleOf(module, yield* fs.readFileString(module))
		})
	/**
	 * Whether a file of the Effect UI app sits in a group folder of `components/` or `kit/`, as `components/form/`. Such
	 * a folder sorts shared modules by topic, and each file keeps its full name, as `components/form/formFields.ts`.
	 */
	const isInGroupFolder = (file) => {
		const segments = appLayout?.inside(file)?.split("/") ?? []
		return segments.length > 2 && (segments[0] === "components" || segments[0] === "kit")
	}
	// A machine folder holds model.ts, message.ts and update.ts, and its index.ts is the machine's namespace.
	const machineFolders = new Set(
		files
			.filter((file) => file.endsWith("/update.ts"))
			.map((file) => file.slice(0, -"/update.ts".length))
			.filter((folder) => files.includes(`${folder}/model.ts`) && files.includes(`${folder}/message.ts`))
	)

	for (const file of files) {
		const inside = file.slice((rootOf(layout.sourceRoots, file) ?? "").length + 1)
		// The folders of an app laid out in slices take hyphens, as the URL does. Its files never do.
		const isSliced = appLayout?.hasSlices === true && appLayout.inside(file) !== undefined
		for (const segment of isSliced ? inside.split("/").slice(-1) : inside.split("/"))
			if (/[-_]/.test(segment.replace(/\.(test\.)?tsx?$/, "")))
				problems.push(`${file}: "${segment}" uses - or _. Name files and folders in camelCase or PascalCase.`)
		if (sharedHooks !== undefined && inside.split("/").includes("hooks") && !file.startsWith(`${sharedHooks}/`))
			problems.push(
				`${file}: a hook sits beside the components that use it. Only ${sharedHooks}/ groups shared hooks in a folder.`
			)
		const name = stem(file)
		// A hook's test renders it, so it is a .tsx file named after the hook.
		if (file.endsWith(".tsx") && name !== "index" && !frameworkFiles.has(file) && !/^([A-Z]|use[A-Z])/.test(name))
			problems.push(`${file}: a component file takes its component's PascalCase name.`)
		if (name === "index" && !isEntry(file) && !machineFolders.has(file.slice(0, file.lastIndexOf("/"))))
			problems.push(`${file}: index.ts marks a package or slice entry. Name this file for its main export.`)
		if (vagueNames.has(name.toLowerCase()))
			problems.push(
				`${file}: "${name}" says what kind of code this is, not what it holds. Name it for its main export.`
			)
		const renamed = frameworkFiles.has(file) || isInGroupFolder(file) ? undefined : withoutFolderName(inside)
		if (renamed !== undefined) {
			const folder = file.slice(0, file.lastIndexOf("/"))
			problems.push(
				`${file}: the file repeats its folder's name. Name it ${folder}/${renamed}, which callers read as ${fileNameOf(`${folder}/${moduleStemOf(renamed)}.ts`)}, or as ${qualifiedNameOf(`${folder}/${moduleStemOf(renamed)}.ts`, rootOf(layout.sourceRoots, file))} beside another import of that name.`
			)
		}
		if (!frameworkFiles.has(file) && isNamedLikeFolder(file)) {
			const folder = file.slice(0, file.lastIndexOf("/"))
			const module = moduleStemOf(file)
			const isTest = /\.test\.[cm]?[jt]sx?$/.test(file)
			const tested = [`${folder}/${module}.ts`, `${folder}/${module}.tsx`].find((each) => files.includes(each))
			// A module drawn with h is PascalCase in an Effect UI app, which the layout check below reports.
			const isDrawn = tested !== undefined && (yield* uiModuleIn(tested)) !== undefined
			if (isDrawn) continue
			problems.push(
				isTest
					? `${file}: the test repeats its folder's name. Name it for the module it tests, once that module is named for what it provides.`
					: `${file}: the file repeats its folder's name. Name it for what it provides, as queries.ts for a module of queries.`
			)
		}
		if (/(Layer|Live)$/.test(name) && layout.contexts.some((folder) => file.startsWith(`${folder}/`)))
			problems.push(
				`${file}: a module of layers is named for what it puts together, so callers read Orders.layer, never ${name}.layer.`
			)
	}

	const byPackage = new Map()
	for (const file of files) {
		if (/\.test\.tsx?$/.test(file) || roleNames.has(stem(file))) continue
		const owner = rootOf(layout.sourceRoots, file) ?? ""
		const names = byPackage.get(owner) ?? new Map()
		// A camelCase module reads with its folder's name, so inventory/queries.ts and catalog/queries.ts differ, and
		// inventory/queries.ts clashes with inventory/inventoryQueries.ts.
		const qualified = qualifiedNameOf(file, owner === "" ? undefined : owner)
		names.set(qualified, [...(names.get(qualified) ?? []), file])
		byPackage.set(owner, names)
	}
	for (const names of byPackage.values())
		for (const [name, group] of names) {
			// A port and its adapters share a name on purpose: application/OrderStore.ts, infrastructure/Demo/OrderStore.ts.
			const outsideAdapters = group.filter((file) => !file.includes("/infrastructure/"))
			if (group.length > 1 && outsideAdapters.length > 1)
				problems.push(
					`${group.join(", ")}: two modules read as "${name}" in one package, counting a camelCase file's folder. Name each for what it holds.`
				)
		}

	const banned = layout.glossary
		.flatMap((entry) => entry.retire.map((word) => words(word)))
		.filter((term) => term.length > 0)
		.filter((term, index, terms) => terms.findIndex((other) => other.join(" ") === term.join(" ")) === index)
		.map((term) => ({ spelled: term.join(" "), words: term.map(singular) }))
	for (const file of files) {
		const text = yield* fs.readFileString(file)
		// Each line is split into words once, not once per retired term, which made the check take minutes.
		const nameWords = words(file.slice((rootOf(layout.sourceRoots, file) ?? "").length + 1)).map(singular)
		const lines = text.split("\n").map((line) => lineRuns(line).map((run) => run.map(singular)))
		for (const term of banned) {
			const { spelled } = term
			if (outsideWords.some((rule) => rule.term === spelled && rule.isIn(file))) continue
			if (containsWords(nameWords, term.words))
				problems.push(
					`${file}: the file name uses "${spelled}", which the glossary in domain-model.json retires.`
				)
			lines.forEach((runs, index) => {
				if (runs.some((run) => containsWords(run, term.words)))
					problems.push(
						`${file}:${index + 1}: uses "${spelled}", which the glossary in domain-model.json retires.`
					)
			})
		}
	}

	// A folder never shares its name with a sibling file, so `./model` and `./model/x` point at related code.
	const folders = new Set(
		files.flatMap((file) =>
			file
				.split("/")
				.slice(1, -1)
				.map((_, index) =>
					file
						.split("/")
						.slice(0, index + 2)
						.join("/")
				)
		)
	)
	for (const file of files) {
		const sibling = file.replace(/\.(d\.)?tsx?$/, "")
		if (sibling !== file && !file.includes(".test.") && folders.has(sibling))
			problems.push(
				`${file}: ${sibling}/ is a folder with the same name. Rename the folder for what it holds, as Order/domain/ holds the order's domain nouns beside Order/model.ts.`
			)
	}

	// Every component in a workflow's ui/ folder starts with the folder's prefix.
	for (const file of files) {
		const folder = file.slice(0, file.lastIndexOf("/"))
		if (
			componentPrefixes === undefined ||
			frontend === undefined ||
			!file.endsWith(".tsx") ||
			file.includes(".test.") ||
			!globMatcher([`${frontend}/[A-Z]*/**/ui`, `${frontend}/[A-Z]*/**/ui/*`])(folder)
		)
			continue
		const prefixes = componentPrefixes[folder]
		if (prefixes === undefined) problems.push(`${file}: ${folder} has no prefix. Declare one in componentPrefixes.`)
		else if (!prefixes.some((prefix) => stem(file).startsWith(prefix)))
			problems.push(`${file}: components in ${folder} start with ${prefixes.join(" or ")}.`)
	}

	// A component file takes its main export's name, or names a family that every export belongs to.
	for (const file of files) {
		if (!file.endsWith(".tsx") || file.endsWith(".test.tsx") || stem(file) === "index" || frameworkFiles.has(file))
			continue
		const exported = Array.from(
			(yield* fs.readFileString(file)).matchAll(
				/^export (?:default )?(?:async )?(?:function|const|let|class) (\w+)/gm
			),
			(match) => match[1] ?? ""
		)
		const name = stem(file)
		const family = words(name).map(singular)
		const isMember = (symbol) => {
			const parts = words(symbol).map(singular)
			let next = 0
			for (const part of parts) if (part === family[next]) next++
			return next === family.length
		}
		// Every export counts, hooks and helpers included, so a file that exports its own name holds nothing else.
		const isMisnamed =
			exported.length === 1
				? exported[0] !== name
				: !exported.every((symbol) => symbol === name || isMember(symbol))
		if (isMisnamed)
			problems.push(
				`${file}: exports ${exported.join(", ")}. Name the file for its main export, or name exports for the family the file holds, as OrderCard.tsx holds OrderSummaryCard and OrderDetailCard.`
			)
	}

	for (const file of files) {
		const test = file.match(/^(.*)\.test\.tsx?$/)
		if (test === null || orphanTests.has(file)) continue
		const module = testedModule(test[1] ?? "")
		const isCovered = (yield* fs.exists(`${module}.ts`)) || (yield* fs.exists(`${module}.tsx`))
		// A test named like its folder is reported with the file names above.
		if (!isCovered && !isNamedLikeFolder(file))
			problems.push(
				`${file}: a test sits beside the module it tests, as ${path.basename(module)}.ts. Name it for that module.`
			)
	}

	/**
	 * What the slices layout refuses of where a file sits: a folder not named in lowercase words joined with hyphens, a
	 * file directly in `domain/`, and a file of a slice outside its `services/`, `queries/`, `presentation/` and `components/`.
	 */
	const sliceProblemsOf = (file, area) => {
		const guide = "See docs/NAMING.md, Lay out an Effect UI app."
		const folders = area.path.split("/").slice(0, -1)
		const misnamed = folders.filter((folder) => !hyphenated.test(folder))
		return [
			...misnamed.map(
				(folder) =>
					`${file}: "${folder}" is a folder of an app laid out in slices, so it takes lowercase words joined with hyphens, as the URL does. ${guide}`
			),
			...(area.area === "domain" && area.segments.length === 2
				? [
						`${file}: domain/ holds only folders, one per slice. Move the module into the folder of the type it describes, as domain/parts/. ${guide}`,
					]
				: []),
			...(area.area === "feature" && (area.segments.length < 3 || !sliceFolders.includes(area.segments[1]))
				? [
						`${file}: a slice holds only ${sliceFolders.map((folder) => `${folder}/`).join(", ")}. Move what is pure to domain/${area.feature}/, and keep any other module beside the file that uses it. ${guide}`,
					]
				: []),
		]
	}

	// Without this, an app whose Effect UI isn't found would skip every check of its layout and still pass.
	if (layout.frontend.app !== undefined && layout.frontend.framework === undefined && !isEffectUi)
		for (const file of files.filter((candidate) => candidate.startsWith(`${layout.frontend.app}/`)))
			if (/\bfrom "(?:@effect\/ui|effect\/ui)[/"]/.test(yield* fs.readFileString(file))) {
				problems.push(
					`architecture.config.ts: ${file} imports Effect UI, but no package.json of the app depends on @effect/ui, so nothing checks the app's layout. Set frontend.framework to "effect-ui". See docs/NAMING.md, Lay out an Effect UI app.`
				)
				break
			}

	// The layout of an Effect UI app, as Effect UI's guide « Organizing an app » lays it out. See docs/NAMING.md, Lay
	// out an Effect UI app.
	if (appLayout !== undefined) {
		const app = appLayout.app
		const guide = "See docs/NAMING.md, Lay out an Effect UI app."
		// The root holds only its root files and folders. An app at the project's root has no root of its own to check.
		if (app !== "." && app !== "" && (yield* fs.exists(app)))
			for (const name of (yield* fs.readDirectory(app)).filter((entry) => !entry.startsWith(".")).sort()) {
				const entry = `${app}/${name}`
				const isFolder = (yield* fs.stat(entry)).type === "Directory"
				if (isFolder && !appLayout.isRootFolderAllowed(name))
					problems.push(
						appLayout.slices !== undefined && hyphenated.test(name)
							? `${entry}/: no slice is named ${name}. List it in frontend.slices of architecture.config.ts if it is a domain type of its own, or move what it holds into the slice of the type it is about. ${guide}`
							: appLayout.hasSlices
								? `${entry}/: a slice takes its domain type's name in lowercase words joined with hyphens, as work-orders/. ${guide}`
								: `${entry}/: the root of an Effect UI app holds only the folders ${appLayout.rootFolders.map((folder) => `${folder}/`).join(", ")} and one folder per feature. List a feature's folder in frontend.features of architecture.config.ts, or move what it holds into those folders. ${guide}`
					)
				else if (!isFolder && !isExempt(entry) && !appLayout.isRootFileAllowed(name))
					problems.push(
						`${entry}: the root of an Effect UI app holds only ${appLayout.rootFiles.join(", ")}, their tests, and its folders. Move it into the folder that owns it: a feature's folder, components/, kit/, domain/ or queries/. ${guide}`
					)
			}
		// Each page sits in the folder its route's static segments name. Only routes written as string literals count.
		const routesFile = [`${app}/routes.ts`, `${app}/routes.tsx`].find((file) => files.includes(file))
		const pageFolders = new Set(
			routesFile === undefined
				? []
				: routePathsIn(routesFile, yield* fs.readFileString(routesFile)).map((route) =>
						pageFolderOf(route, appLayout.hasSlices)
					)
		)
		for (const file of files) {
			const area = appLayout.areaOf(file)
			if (area === undefined) continue
			if (appLayout.hasSlices) problems.push(...sliceProblemsOf(file, area))
			if (/\.test\.[cm]?[jt]sx?$/.test(file) || frameworkFiles.has(file)) continue
			const module = yield* uiModuleIn(file)
			const base = baseOf(file)
			const folder = file.slice(0, file.lastIndexOf("/"))
			if (area.area === "pages") {
				const pageFolder = area.segments.slice(1, -1).join("/")
				// In an app laid out in slices, the Commands and plain values only one page uses sit beside it.
				if (appLayout.hasSlices && module === undefined && !base.endsWith("Page")) {
					const hasPage = files.some(
						(other) => other.slice(0, other.lastIndexOf("/")) === folder && baseOf(other).endsWith("Page")
					)
					if (!hasPage)
						problems.push(
							`${file}: a module in pages/ that is no page sits beside the page that uses it. Move it into that page's folder, or into the slice of the type it is about. ${guide}`
						)
					continue
				}
				if (!/^[A-Z][A-Za-z0-9]*Page$/.test(base))
					problems.push(
						`${file}: pages/ holds one file per route, named for its page component, as PartPage.ts. Move what this module holds into the feature that uses it or into components/, so the page only puts its route's screen together. ${guide}`
					)
				else if (module?.kind !== "component" || !module.exports.some((entry) => entry.name === base))
					problems.push(`${file}: a page file makes its page component and exports it by its name, ${base}.`)
				else if (pageFolders.size > 0 && !pageFolders.has(pageFolder))
					problems.push(
						`${file}: a page sits in the folder its route's path names, one folder per static segment. No route of ${routesFile} names pages/${pageFolder === "" ? "" : `${pageFolder}/`}: a param segment gets no folder, as /parts/:id is pages/parts/. ${guide}`
					)
				continue
			}
			if (module === undefined || base === "index") continue
			const target = /^[A-Z]/.test(base) ? base : pascal(base === "component" ? path.basename(folder) : base)
			if (!/^[A-Z]/.test(base))
				problems.push(
					`${file}: it draws with h, so it is PascalCase and named for its main export, as Effect UI names its components and views. Name it ${folder}/${target}.ts, export ${target} from it, and import it by name: import { ${target} } from "…". ${guide}`
				)
			else if (!module.exports.some((entry) => entry.name === base))
				problems.push(
					`${file}: it draws with h, so it is named for its main export. Export ${base} from it, or name the file for the component or view it exports. ${guide}`
				)
			const isPlaced =
				area.area === "root" ||
				area.area === "kit" ||
				area.area === "components" ||
				area.area === "test" ||
				area.area === "other" ||
				(area.area === "feature" && area.segments[1] === "components")
			if (!isPlaced)
				problems.push(
					`${file}: it draws with h, so it lives in ${area.area === "feature" ? `${app}/${area.featureRoot}/components/${target}.ts when only ${area.feature} uses it, ` : ""}components/ when several features or pages use it, or kit/ when it is unstyled and no feature owns it. ${guide}`
				)
		}
	}

	const cliFolders = layout.cliFolders.flatMap((pattern) =>
		scanGlob(`${pattern}/*.ts`, process.cwd()).map((file) => path.dirname(file))
	)
	for (const cliDirectory of new Set(cliFolders)) {
		const directory = path.dirname(path.dirname(cliDirectory))
		const manifest = path.join(directory, "package.json")
		const folder = path.relative(directory, cliDirectory)
		const scripts = (yield* decodePackage(yield* fs.readFileString(manifest))).scripts
		for (const cli of (yield* fs.readDirectory(cliDirectory)).filter((file) => /^[a-z][A-Za-z]*\.ts$/.test(file))) {
			const expected = scriptName(cli.replace(".ts", ""))
			const command = scripts[expected]
			if (command === undefined || !command.includes(`${folder}/${cli}`))
				problems.push(
					`${cliDirectory}/${cli}: package.json needs the script "${expected}": "bun ${folder}/${cli}".`
				)
		}
	}

	if (problems.length > 0) {
		for (const problem of problems) yield* Effect.logError(problem)
		return yield* Effect.fail(`Names that docs/NAMING.md rules out (${problems.length})`)
	}
	yield* Effect.log(`File names, glossary words, and script names follow docs/NAMING.md (${files.length} files).`)
})

// oxlint-disable-next-line effecttsgo/strict-effect-provide -- CLI composition root provides the platform services once before execution.
NodeRuntime.runMain(program.pipe(Effect.provide(NodeServices.layer)))
