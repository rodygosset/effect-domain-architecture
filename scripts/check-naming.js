/**
 * Fail on file and script names that docs/NAMING.md rules out: kebab-case or snake_case files and folders, component
 * files that are not PascalCase, `index.ts` files that are not entries, vague or repeated module names, context modules
 * named `*Layer` or `*Live`, words the glossary retires as whole words, tests with no module of their name beside them,
 * hook folders outside the shared hooks folder, component files not named for their export, command-line scripts
 * whose package script name does not match the file, camelCase files that repeat their folder's name or take it
 * whole, and Effect UI components with tests of their own outside a folder named for them. `architecture.config.ts` says where the code
 * lives.
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect, FileSystem, Path, Schema } from "effect"
import { loadConfig } from "../config.js"
import { isEffectUiProject, makesComponent } from "../lint/effectUi.js"
import { globMatcher, rootOf, scanGlob } from "../lint/glob.js"
import { moduleStemOf, namespaceOf, qualifiedNameOf, startsWithWords } from "../lint/moduleNames.js"

/** The project's `architecture.config.ts`. */
const layout = await loadConfig()

const frontend = layout.frontend.root
const isExempt = globMatcher(layout.naming.exempt)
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
 * Whether `term` appears as whole words, in order, inside `text`. A plural counts as the word.
 *
 * @param {ReadonlyArray<string>} text
 * @param {ReadonlyArray<string>} term
 */
const containsWords = (text, term) =>
	text.some((_, start) => term.every((word, offset) => singular(text[start + offset] ?? "") === singular(word)))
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
 * Whether a camelCase file takes its folder's whole name, as `stockNameDialog/stockNameDialog.ts` and its tests
 * `stockNameDialog/stockNameDialog.scene.test.ts` do. The folder already names the module, so the file names what it
 * provides: `component.ts` for the module that makes the component, or `queries.ts` for a module of queries.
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
 * The modules a test may cover, by path without extension. `x.test.ts`, `x.scene.test.ts`, `x.story.test.ts` and
 * `x.play.test.ts` cover `x`. `scene.test.ts`, `story.test.ts`, `play.test.ts` and `component.test.ts` in a folder cover
 * the folder's `component.ts`, or its `index.ts`, unless a module of their own name sits beside them.
 *
 * @param {string} test The test's path without `.test.ts`.
 */
const testedModules = (test) => {
	const folder = test.slice(0, test.lastIndexOf("/"))
	const name = test.slice(test.lastIndexOf("/") + 1)
	// `x/x` too, so a test isn't reported twice while `x/x.ts` waits to become `x/component.ts`.
	if (componentTestKinds.has(name))
		return [test, `${folder}/component`, `${folder}/index`, `${folder}/${folder.split("/").at(-1)}`]
	const kind = name.split(".").at(-1) ?? ""
	return [componentTestKinds.has(kind) && name.includes(".") ? test.slice(0, -kind.length - 1) : test]
}

/** The folders of the frontend, those the config sets. Every file is in the frontend when it sets none. */
const frontendFolders = [layout.frontend.app, layout.frontend.root, layout.frontend.pages].filter(
	(folder) => folder !== undefined
)
/** @param {string} file */
const isFrontendFile = (file) =>
	frontendFolders.length === 0 ||
	frontendFolders.some((folder) => folder === "." || file.startsWith(`${folder.replace(/\/$/, "")}/`))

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
	/** Whether `module`, one of `files`, makes an Effect UI component. */
	const isComponent = (module) =>
		Effect.gen(function* () {
			if (!isEffectUi || !isFrontendFile(module) || !files.includes(module)) return false
			return makesComponent(module, yield* fs.readFileString(module))
		})
	// A machine folder holds model.ts, message.ts and update.ts, and its index.ts is the machine's namespace.
	const machineFolders = new Set(
		files
			.filter((file) => file.endsWith("/update.ts"))
			.map((file) => file.slice(0, -"/update.ts".length))
			.filter((folder) => files.includes(`${folder}/model.ts`) && files.includes(`${folder}/message.ts`))
	)

	for (const file of files) {
		const inside = file.slice((rootOf(layout.sourceRoots, file) ?? "").length + 1)
		for (const segment of inside.split("/"))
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
		const renamed = frameworkFiles.has(file) ? undefined : withoutFolderName(inside)
		if (renamed !== undefined) {
			const folder = file.slice(0, file.lastIndexOf("/"))
			problems.push(
				`${file}: the file repeats its folder's name. Name it ${folder}/${renamed}, which callers read with its folder, as ${qualifiedNameOf(`${folder}/${moduleStemOf(renamed)}.ts`, rootOf(layout.sourceRoots, file))}.`
			)
		}
		if (!frameworkFiles.has(file) && isNamedLikeFolder(file)) {
			const folder = file.slice(0, file.lastIndexOf("/"))
			const module = moduleStemOf(file)
			const kind = path
				.basename(file)
				.slice(module.length + 1)
				.replace(/\.?test\.[cm]?[jt]sx?$/, "")
			const isTest = /\.test\.[cm]?[jt]sx?$/.test(file)
			const tested = [`${folder}/${module}.ts`, `${folder}/${module}.tsx`].find((each) => files.includes(each))
			const makesOne = tested !== undefined && (yield* isComponent(tested))
			// The namespace it reads as once each file named like its folder is renamed: catalog/deleteDialog/component.ts
			// reads as CatalogDeleteDialog when inventory/deleteDialog/ is a component's folder too.
			const owner = rootOf(layout.sourceRoots, file)
			const renamedFiles = files
				.filter((each) => rootOf(layout.sourceRoots, each) === owner)
				.map((each) =>
					isNamedLikeFolder(each) && !/\.test\./.test(each)
						? `${each.slice(0, each.lastIndexOf("/"))}/component.ts`
						: each
				)
			const component = namespaceOf(`${folder}/component.ts`, owner, renamedFiles)
			if (isTest && componentTestKinds.has(kind))
				problems.push(`${file}: the test repeats its folder's name. Name it ${folder}/${kind}.test.ts.`)
			else if (isTest)
				problems.push(
					makesOne
						? `${file}: the test repeats its folder's name. Name it ${folder}/component.test.ts, beside ${folder}/component.ts.`
						: `${file}: the test repeats its folder's name. Name it for the module it tests, once that module is named for what it provides.`
				)
			else
				problems.push(
					makesOne
						? `${file}: the file repeats its folder's name. It makes the component its folder names, so name it ${folder}/component.ts, which callers read as ${component}.`
						: `${file}: the file repeats its folder's name. Name it for what it provides, as queries.ts for a module of queries, which callers read with its folder.`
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
	for (const file of files) {
		const text = yield* fs.readFileString(file)
		for (const term of banned) {
			const spelled = term.join(" ")
			if (outsideWords.some((rule) => rule.term === spelled && rule.isIn(file))) continue
			if (containsWords(words(file.slice((rootOf(layout.sourceRoots, file) ?? "").length + 1)), term))
				problems.push(
					`${file}: the file name uses "${spelled}", which the glossary in domain-model.json retires.`
				)
			text.split("\n").forEach((line, index) => {
				if (lineRuns(line).some((run) => containsWords(run, term)))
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
		// A test named like its folder is reported with the file names above.
		if (test === null || orphanTests.has(file) || isNamedLikeFolder(file)) continue
		const modules = testedModules(test[1] ?? "")
		let isCovered = false
		for (const module of modules)
			isCovered ||= (yield* fs.exists(`${module}.ts`)) || (yield* fs.exists(`${module}.tsx`))
		if (!isCovered)
			problems.push(
				`${file}: a test sits beside the module it tests, as ${path.basename(modules[0] ?? "")}.ts. Name it for that module.`
			)
	}

	// An Effect UI component with Scene, Story or Play tests lives in a folder named for it: partSheet/index.ts,
	// partSheet/component.ts, and its tests partSheet/scene.test.ts, story.test.ts and play.test.ts. A plain test, as
	// main.test.ts, may test helpers of a module that also makes a component, so it doesn't count.
	if (isEffectUi) {
		const reported = new Set()
		for (const file of files) {
			const match = file.match(/^(.*)\/([^/.]+)\.(scene|story|play)\.test\.tsx?$/)
			if (match === null || !isFrontendFile(file)) continue
			const [, folder = "", name = "", kind = ""] = match
			const module = [`${folder}/${name}.ts`, `${folder}/${name}.tsx`].find((candidate) =>
				files.includes(candidate)
			)
			// A test named like its folder is reported with the file names above.
			if (module === undefined || reported.has(module) || path.basename(folder) === name) continue
			if (name === "component") {
				problems.push(
					`${file}: the component's folder already names it. Name the test ${folder}/${kind}.test.ts.`
				)
				continue
			}
			if (!(yield* isComponent(module))) continue
			reported.add(module)
			// The folder takes the name the file has once it stops repeating its own folder's name.
			const inside = module.slice((rootOf(layout.sourceRoots, module) ?? "").length + 1)
			const target = moduleStemOf(withoutFolderName(inside) ?? name)
			problems.push(
				`${module}: a component with Scene, Story or Play tests lives in a folder named for it. Move it to ${folder}/${target}/component.ts, export it from ${folder}/${target}/index.ts, and name its tests in that folder scene.test.ts, story.test.ts and play.test.ts.`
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
