import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { loadConfig } from "../config.js"
import { auditProgram } from "../program/audit.js"

const packageRoot = path.resolve(import.meta.dirname, "..")
const oxlint = path.join(packageRoot, "node_modules/oxlint/bin/oxlint")
const projects = fs.mkdtempSync(path.join(os.tmpdir(), "effect-domain-module-names-"))

const tsconfig = JSON.stringify({
	compilerOptions: { module: "ESNext", moduleResolution: "Bundler", strict: true, noEmit: true, skipLibCheck: true },
	include: ["src/**/*"],
})
const effectUiPackage = JSON.stringify({ dependencies: { "@effect/ui": "0.0.0" } })

/** Writes a project with `files` under a new folder and returns that folder. */
function write(name, files) {
	const root = path.join(projects, name)
	for (const [file, content] of Object.entries({ "tsconfig.json": tsconfig, ...files })) {
		fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
		fs.writeFileSync(path.join(root, file), content)
	}
	return root
}

/** Runs check-naming in `root` and returns each problem line, without the logger's prefix. */
function naming(root) {
	const result = spawnSync("node", [path.join(packageRoot, "bin.js"), "check-naming"], {
		cwd: root,
		encoding: "utf8",
	})
	return `${result.stdout}${result.stderr}`
		.split("\n")
		.flatMap((line) => {
			const match = line.match(/ERROR \(#\d+\): (src\/.*)$/)
			return match === null ? [] : [match[1]]
		})
		.sort()
}

/** Lints `root` with only `rules` on, and returns each finding as `file:line rule: message`. */
function lint(root, rules) {
	const config = {
		jsPlugins: [path.join(packageRoot, "lint/index.js")],
		categories: { correctness: "off" },
		rules: Object.fromEntries(rules.map((rule) => [`effect-domain/${rule}`, "error"])),
	}
	fs.writeFileSync(path.join(root, ".oxlintrc.json"), JSON.stringify(config))
	const result = spawnSync("node", [oxlint, "--disable-nested-config", "--format", "json", "."], {
		cwd: root,
		encoding: "utf8",
	})
	// oxlint-disable-next-line eslint/no-restricted-properties -- oxlint's own JSON report.
	const report = JSON.parse(result.stdout)
	const crash = report.diagnostics.find((diagnostic) => diagnostic.message.startsWith("Error running JS plugin"))
	if (crash) throw new Error(crash.message)
	return report.diagnostics
		.map(
			(diagnostic) =>
				`${diagnostic.filename}:${diagnostic.labels[0].span.line} ${diagnostic.code.replace(/^.*\((.+)\)$/, "$1")}: ${diagnostic.message}`
		)
		.sort()
}

const component = (name) => `import { Html } from "@effect/ui/html"

export const Component = Html.component({ name: "${name}" }).make({ view: (h) => h.div })
`
const helper = `export const byId = (id: string) => id\nexport const all = () => []\n`

// check-naming: a camelCase file never repeats its folder's name, module names count the folder, and an Effect UI
// component with Scene, Story or Play tests lives in a folder named for it.
const namingFiles = {
	"package.json": effectUiPackage,
	"architecture.config.ts": `export default {
	sourceRoots: ["src"],
	frontend: { app: "src" },
	glossary: [{ term: "Preventive task", retire: [] }],
}
`,
	"src/inventory/inventoryQueries.ts": helper,
	"src/inventory/inventoryQueries.test.ts": helper,
	"src/quality/qualityCsv.ts": helper,
	// A glossary term that starts with the folder's word names the entity, not the folder.
	"src/preventive/preventiveTaskForm.ts": helper,
	"src/preventive/preventiveQueries.ts": helper,
	// A PascalCase file is named for its one export, and a file named like its folder is the folder's main module.
	"src/quality/QualityCycle.ts": `export class QualityCycle {}\n`,
	"src/partSheet/partSheet.ts": component("PartSheet"),
	"src/partSheet/index.ts": `export * as PartSheet from "./partSheet"\n`,
	"src/partSheet/scene.test.ts": helper,
	"src/partSheet/story.test.ts": helper,
	// Two files that differ by folder no longer clash. Two that read the same with their folder still do.
	"src/catalog/queries.ts": helper,
	"src/stock/queries.ts": helper,
	"src/inventory/partSearch.ts": helper,
	"src/inventoryPart/search.ts": helper,
	// A component whose Scene test sits flat beside it.
	"src/catalog/elementPicker.ts": component("ElementPicker"),
	"src/catalog/elementPicker.scene.test.ts": helper,
	"src/catalog/catalogDeleteDialog.ts": component("CatalogDeleteDialog"),
	"src/catalog/catalogDeleteDialog.story.test.ts": helper,
	// A component in its own folder names its tests for their kind alone.
	"src/themeSheet/themeSheet.ts": component("ThemeSheet"),
	"src/themeSheet/index.ts": `export * as ThemeSheet from "./themeSheet"\n`,
	"src/themeSheet/themeSheet.play.test.ts": helper,
	// A plain test beside a component may test its helpers, and a module that makes no component has no folder rule.
	"src/catalog/targetPicker.ts": component("TargetPicker"),
	"src/catalog/targetPicker.test.ts": helper,
	"src/catalog/elementSearch.ts": helper,
	"src/catalog/elementSearch.scene.test.ts": helper,
}
const namingRoot = write("naming", namingFiles)
const problems = naming(namingRoot)
const repeats = (file, renamed, namespace) =>
	`${file}: the file repeats its folder's name. Name it ${renamed}, which callers read with its folder, as ${namespace}. Only a folder's main module takes the folder's own name, as partSheet/partSheet.ts.`
const moves = (file, folder, target) =>
	`${file}: a component with Scene, Story or Play tests lives in a folder named for it. Move it to ${folder}/${target}/${target}.ts, export it from ${folder}/${target}/index.ts, and name its tests in that folder scene.test.ts, story.test.ts and play.test.ts.`
assert.deepEqual(
	problems,
	[
		repeats(
			"src/catalog/catalogDeleteDialog.story.test.ts",
			"src/catalog/deleteDialog.story.test.ts",
			"CatalogDeleteDialog"
		),
		repeats("src/catalog/catalogDeleteDialog.ts", "src/catalog/deleteDialog.ts", "CatalogDeleteDialog"),
		moves("src/catalog/catalogDeleteDialog.ts", "src/catalog", "deleteDialog"),
		moves("src/catalog/elementPicker.ts", "src/catalog", "elementPicker"),
		repeats("src/inventory/inventoryQueries.test.ts", "src/inventory/queries.test.ts", "InventoryQueries"),
		repeats("src/inventory/inventoryQueries.ts", "src/inventory/queries.ts", "InventoryQueries"),
		'src/inventory/partSearch.ts, src/inventoryPart/search.ts: two modules read as "InventoryPartSearch" in one package, counting a camelCase file\'s folder. Name each for what it holds.',
		repeats("src/preventive/preventiveQueries.ts", "src/preventive/queries.ts", "PreventiveQueries"),
		repeats("src/quality/qualityCsv.ts", "src/quality/csv.ts", "QualityCsv"),
		"src/themeSheet/themeSheet.play.test.ts: the component's folder already names it. Name the test src/themeSheet/play.test.ts.",
	].sort(),
	"check-naming"
)

// Without Effect UI, a component is any module, so the folder rule stays off.
fs.writeFileSync(path.join(namingRoot, "package.json"), "{}")
assert.deepEqual(
	naming(namingRoot).filter((problem) => problem.includes("component")),
	[],
	"check-naming without Effect UI"
)

// Lint: a namespace takes its folder's name when another module of the package shares its file name.
const imports = {
	"package.json": JSON.stringify({ ...JSON.parse(effectUiPackage), imports: { "#app/*": "./src/*.ts" } }),
	"architecture.config.ts": `export default { sourceRoots: ["src"], frontend: { app: "src" } }\n`,
	"src/inventory/queries.ts": helper,
	"src/catalog/queries.ts": helper,
	"src/inventory/partCsv.ts": helper,
	"src/page.ts": `import { byId as inventoryById } from "#app/inventory/queries"
import { all as allParts } from "./inventory/partCsv"

export const used = [inventoryById, allParts]
`,
	// A view module may name its exports for its file or for its folder and file.
	"src/inventory/row.ts": `import type { Html } from "@effect/ui/html"

export const InventoryRow = <M>(h: Html.H<M>) => h.li
export const RowTotal = <M>(h: Html.H<M>) => h.span
export type InventoryRowTone = "Neutral"
export const Total = <M>(h: Html.H<M>) => h.span
`,
	"src/catalog/row.ts": `import type { Html } from "@effect/ui/html"

export const CatalogRow = <M>(h: Html.H<M>) => h.li
`,
}
const importsRoot = write("imports", imports)
assert.deepEqual(
	lint(importsRoot, ["prefer-namespace-imports", "view-module-names"]),
	[
		'src/page.ts:1 prefer-namespace-imports: Do not rename byId as inventoryById on import. Read the module as a namespace: import * as InventoryQueries from "#app/inventory/queries", then InventoryQueries.byId. See docs/NAMING.md, Namespaces.',
		'src/page.ts:2 prefer-namespace-imports: Do not rename all as allParts on import. Read the module as a namespace: import * as PartCsv from "./inventory/partCsv", then PartCsv.all. See docs/NAMING.md, Namespaces.',
		"src/inventory/row.ts:6 view-module-names: Total is a view function this view module exports. Effect UI's kit names a module's main view function after the module and starts each other one with it: Button.ts exports Button, and Dialog.ts exports DialogTrigger. Name it InventoryRow if it is this module's main view function, or InventoryRowTotal. See docs/NAMING.md, View functions.",
	].sort(),
	"lint"
)

// check-program: a namespace module's exports repeat neither of its names, and the namespace it suggests takes the
// folder when the file name is shared.
const programFiles = {
	"architecture.config.ts": `export default {
	sourceRoots: ["src"],
	frontend: { app: "src", namespaceModules: ["src/inventory/queries.ts", "src/catalog/queries.ts"] },
}
`,
	"src/inventory/queries.ts": `export const inventoryQueriesFor = (id: string) => id\nexport const all = () => []\n`,
	"src/catalog/queries.ts": `export const queriesFor = (id: string) => id\nexport const byId = (id: string) => id\n`,
	"src/page.ts": `import { all } from "./inventory/queries"\n\nexport const used = [all]\n`,
}
const programRoot = write("program", programFiles)
const findings = auditProgram(programRoot, await loadConfig(programRoot))
	.map((finding) => `${finding.file}:${finding.line} ${finding.rule}: ${finding.message}`)
	.sort()
assert.deepEqual(
	findings,
	[
		"src/catalog/queries.ts:1 module-prefix: queriesFor repeats its module name (Queries); consumers read it through the namespace, so drop the prefix.",
		"src/inventory/queries.ts:1 module-prefix: inventoryQueriesFor repeats its module name (InventoryQueries); consumers read it through the namespace, so drop the prefix.",
		'src/page.ts:1 concept-namespace: Read the queries module through its namespace: import * as InventoryQueries from "./inventory/queries", then InventoryQueries.member.',
	],
	"check-program"
)

fs.rmSync(projects, { recursive: true, force: true })
process.stdout.write(
	"module names passed: a file doesn't repeat its folder's name, modules count their folder to be told apart, namespaces take the folder when a file name is shared, and a component with Scene, Story or Play tests has a folder of its own.\n"
)
