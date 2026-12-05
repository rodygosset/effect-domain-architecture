import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { loadConfig } from "../config.js"
import { moduleNameOf } from "../lint/effectUi.js"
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

// check-naming: a camelCase file never repeats its folder's name nor takes it whole, module names count the folder, and
// an Effect UI component with Scene, Story or Play tests lives in a folder named for it, made by its component.ts.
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
	// A PascalCase file is named for its one export. A component's folder names it, and its component.ts makes it.
	"src/quality/QualityCycle.ts": `export class QualityCycle {}\n`,
	"src/partSheet/component.ts": component("PartSheet"),
	"src/partSheet/index.ts": `export * as PartSheet from "./component"\n`,
	"src/partSheet/scene.test.ts": helper,
	"src/partSheet/story.test.ts": helper,
	"src/partSheet/component.test.ts": helper,
	"src/partSheet/component.scene.test.ts": helper,
	// A component folder without an index.ts: its tests still test its component.ts.
	"src/teamSheet/component.ts": component("TeamSheet"),
	"src/teamSheet/scene.test.ts": helper,
	// Tests of a component's kind with no component.ts beside them test nothing.
	"src/lonely/scene.test.ts": helper,
	// Two component folders may share a name in different folders.
	"src/catalog/archiveDialog/component.ts": component("CatalogArchiveDialog"),
	"src/stock/archiveDialog/component.ts": component("StockArchiveDialog"),
	// A file named exactly like its folder names what it provides instead: component.ts for a component.
	"src/stockNameDialog/stockNameDialog.ts": component("StockNameDialog"),
	// Two folders of one name make their component.ts read with the folder above.
	"src/inventory/movementDialog/movementDialog.ts": component("InventoryMovementDialog"),
	"src/stock/movementDialog/component.ts": component("StockMovementDialog"),
	// Until they are renamed, two files named like their folders read with the folder above and don't clash.
	"src/catalog/movementDialog/movementDialog.ts": component("CatalogMovementDialog"),
	"src/stockNameDialog/stockNameDialog.test.ts": helper,
	"src/rows/rows.ts": helper,
	"src/rows/rows.test.ts": helper,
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
	"src/themeSheet/component.ts": component("ThemeSheet"),
	"src/themeSheet/index.ts": `export * as ThemeSheet from "./component"\n`,
	"src/themeSheet/themeSheet.play.test.ts": helper,
	// A plain test beside a component may test its helpers, and a module that makes no component has no folder rule.
	"src/catalog/targetPicker.ts": component("TargetPicker"),
	"src/catalog/targetPicker.test.ts": helper,
	"src/catalog/elementSearch.ts": helper,
	"src/catalog/elementSearch.scene.test.ts": helper,
}
const namingRoot = write("naming", namingFiles)
const problems = naming(namingRoot)
const repeats = (file, renamed, own, namespace) =>
	`${file}: the file repeats its folder's name. Name it ${renamed}, which callers read as ${own}, or as ${namespace} beside another import of that name.`
const moves = (file, folder, target) =>
	`${file}: a component with Scene, Story or Play tests lives in a folder named for it. Move it to ${folder}/${target}/component.ts, export it from ${folder}/${target}/index.ts, and name its tests in that folder scene.test.ts, story.test.ts and play.test.ts.`
assert.deepEqual(
	problems,
	[
		repeats(
			"src/catalog/catalogDeleteDialog.story.test.ts",
			"src/catalog/deleteDialog.story.test.ts",
			"DeleteDialog",
			"CatalogDeleteDialog"
		),
		repeats(
			"src/catalog/catalogDeleteDialog.ts",
			"src/catalog/deleteDialog.ts",
			"DeleteDialog",
			"CatalogDeleteDialog"
		),
		moves("src/catalog/catalogDeleteDialog.ts", "src/catalog", "deleteDialog"),
		moves("src/catalog/elementPicker.ts", "src/catalog", "elementPicker"),
		repeats(
			"src/inventory/inventoryQueries.test.ts",
			"src/inventory/queries.test.ts",
			"Queries",
			"InventoryQueries"
		),
		repeats("src/inventory/inventoryQueries.ts", "src/inventory/queries.ts", "Queries", "InventoryQueries"),
		'src/inventory/partSearch.ts, src/inventoryPart/search.ts: two modules read as "InventoryPartSearch" in one package, counting a camelCase file\'s folder. Name each for what it holds.',
		repeats("src/preventive/preventiveQueries.ts", "src/preventive/queries.ts", "Queries", "PreventiveQueries"),
		repeats("src/quality/qualityCsv.ts", "src/quality/csv.ts", "Csv", "QualityCsv"),
		"src/themeSheet/themeSheet.play.test.ts: the test repeats its folder's name. Name it src/themeSheet/play.test.ts.",
		"src/partSheet/component.scene.test.ts: the component's folder already names it. Name the test src/partSheet/scene.test.ts.",
		"src/lonely/scene.test.ts: a test sits beside the module it tests, as scene.ts. Name it for that module.",
		"src/catalog/movementDialog/movementDialog.ts: the file repeats its folder's name. It makes the component its folder names, so name it src/catalog/movementDialog/component.ts, which callers read as MovementDialog.",
		"src/inventory/movementDialog/movementDialog.ts: the file repeats its folder's name. It makes the component its folder names, so name it src/inventory/movementDialog/component.ts, which callers read as MovementDialog.",
		"src/stockNameDialog/stockNameDialog.ts: the file repeats its folder's name. It makes the component its folder names, so name it src/stockNameDialog/component.ts, which callers read as StockNameDialog.",
		"src/stockNameDialog/stockNameDialog.test.ts: the test repeats its folder's name. Name it src/stockNameDialog/component.test.ts, beside src/stockNameDialog/component.ts.",
		"src/rows/rows.ts: the file repeats its folder's name. Name it for what it provides, as queries.ts for a module of queries.",
		"src/rows/rows.test.ts: the test repeats its folder's name. Name it for the module it tests, once that module is named for what it provides.",
	].sort(),
	"check-naming"
)

// Without Effect UI, a component is any module, so the folder rule stays off, and a file named like its folder is named
// for what it provides.
fs.writeFileSync(path.join(namingRoot, "package.json"), "{}")
assert.deepEqual(
	naming(namingRoot).filter((problem) => problem.includes("component")),
	[],
	"check-naming without Effect UI"
)
assert.ok(
	naming(namingRoot).includes(
		"src/stockNameDialog/stockNameDialog.ts: the file repeats its folder's name. Name it for what it provides, as queries.ts for a module of queries."
	),
	"check-naming without Effect UI names a file for what it provides"
)

// Lint: a namespace import takes its module's own name, and its folder's name in front only when another import of
// the same file reads as that name.
const imports = {
	"package.json": JSON.stringify({ ...JSON.parse(effectUiPackage), imports: { "#app/*": "./src/*.ts" } }),
	"architecture.config.ts": `export default {
	sourceRoots: ["src"],
	frontend: { app: "src" },
	contexts: ["src/ordering"],
	entryFiles: ["index.ts", "contract/index.ts"],
}
`,
	"src/api/client.ts": helper,
	// A context's contract entry reads as its context's name.
	"src/ordering/contract/index.ts": `export * as Order from "../domain/Order"\n`,
	"src/ordering/domain/Order.ts": helper,
	"src/contractPage.ts": `import * as Contract from "./ordering/contract"\n\nexport const used = [Contract]\n`,
	"src/orderingPage.ts": `import * as Ordering from "./ordering/contract"\n\nexport const used = [Ordering]\n`,
	"src/inventory/queries.ts": helper,
	"src/catalog/queries.ts": helper,
	"src/quality/csv.ts": helper,
	"src/csvKit.ts": `export const Csv = 1\n`,
	"src/access/teamSheet/component.ts": helper,
	"src/catalog/deleteDialog/component.ts": helper,
	"src/catalog/deleteDialog/index.ts": `export * as DeleteDialog from "./component"\n`,
	"src/inventory/deleteDialog/component.ts": helper,
	"src/inventory/deleteDialog/index.ts": `export * as DeleteDialog from "./component"\n`,
	// A barrel exports a namespace by its module's own name.
	"src/stock/deleteDialog/component.ts": helper,
	"src/stock/deleteDialog/index.ts": `export * as StockDeleteDialog from "./component"\n`,
	// No other import reads as Client, so the folder's name adds nothing.
	"src/clientPage.ts": `import * as ApiClient from "#app/api/client"\n\nexport const used = [ApiClient]\n`,
	"src/api/error.ts": helper,
	// An adapter shares its port's name, so its technology folder always comes first.
	"src/ordering/application/OrderStore.ts": helper,
	"src/ordering/infrastructure/Postgres/OrderStore.ts": helper,
	"src/ordering/infrastructure/Ordering.ts": `import * as OrderStore from "../application/OrderStore"
import * as PostgresOrderStore from "./Postgres/OrderStore"

export const used = [OrderStore, PostgresOrderStore]
`,
	"src/ordering/infrastructure/Seed.ts": `import * as OrderStore from "./Postgres/OrderStore"\n\nexport const used = [OrderStore]\n`,
	// A module named like a JavaScript global takes its folder's name.
	"src/plainPage.ts": `import * as Client from "#app/api/client"
import * as Csv from "./quality/csv"
import * as ApiError from "./api/error"

export const used = [Client, Csv, ApiError]
`,
	// Two imports read as Queries, so each takes its folder's name. Csv collides with an import by name.
	"src/queriesPage.ts": `import * as InventoryQueries from "#app/inventory/queries"
import * as Queries from "./catalog/queries"
import * as QualityCsv from "./quality/csv"
import { Csv } from "./csvKit"

export const used = [InventoryQueries, Queries, QualityCsv, Csv]
`,
	// A renamed member gets the namespace this file would give its module.
	"src/renamePage.ts": `import { byId as inventoryById } from "#app/inventory/queries"
import { byId as teamById } from "./access/teamSheet/component"

export const used = [inventoryById, teamById]
`,
	// Two barrels export a DeleteDialog: the second comes in through its component.ts, named with its folder.
	"src/dialogsPage.ts": `import { DeleteDialog } from "./catalog/deleteDialog"
import { DeleteDialog as InventoryDeleteDialog } from "./inventory/deleteDialog"
import { DeleteDialog as Dialog } from "./catalog/deleteDialog"

export const used = [DeleteDialog, InventoryDeleteDialog, Dialog]
`,
	// A barrel reads as its folder's name, with the folder above beside another barrel of that name.
	"src/barrelsPage.ts": `import * as CatalogDeleteDialog from "./catalog/deleteDialog"
import * as InventoryDeleteDialog from "./inventory/deleteDialog"

export const used = [CatalogDeleteDialog, InventoryDeleteDialog]
`,
	"src/barrelPage.ts": `import * as CatalogDeleteDialog from "./catalog/deleteDialog"\n\nexport const used = [CatalogDeleteDialog]\n`,
	"src/dialogsByPath.ts": `import * as CatalogDeleteDialog from "./catalog/deleteDialog/component"
import * as InventoryDeleteDialog from "./inventory/deleteDialog/component"

export const used = [CatalogDeleteDialog, InventoryDeleteDialog]
`,
	// A view module may name its exports for its file or for its folder and file.
	"src/inventory/row.ts": `import type { Html } from "@effect/ui/html"

export const InventoryRow = <M>(h: Html.H<M>) => h.li
export const RowTotal = <M>(h: Html.H<M>) => h.span
export type InventoryRowTone = "Neutral"
export const Total = <M>(h: Html.H<M>) => h.span
`,
	// A view module in component.ts names its exports for its folder.
	"src/badge/component.ts": `import type { Html } from "@effect/ui/html"

export const Badge = <M>(h: Html.H<M>) => h.span
export const Count = <M>(h: Html.H<M>) => h.span
`,
}
const importsRoot = write("imports", imports)
assert.deepEqual(
	lint(importsRoot, ["prefer-namespace-imports", "view-module-names"]),
	[
		'src/barrelPage.ts:1 prefer-namespace-imports: No other import of this file reads as DeleteDialog, so the folder\'s name adds nothing: import * as DeleteDialog from "./catalog/deleteDialog". See docs/NAMING.md, Namespaces.',
		'src/ordering/infrastructure/Seed.ts:1 prefer-namespace-imports: A namespace takes its module\'s name: import * as PostgresOrderStore from "./Postgres/OrderStore". See docs/NAMING.md, Namespaces.',
		'src/contractPage.ts:1 prefer-namespace-imports: A namespace takes its module\'s name: import * as Ordering from "./ordering/contract". See docs/NAMING.md, Namespaces.',
		'src/clientPage.ts:1 prefer-namespace-imports: No other import of this file reads as Client, so the folder\'s name adds nothing: import * as Client from "#app/api/client". See docs/NAMING.md, Namespaces.',
		'src/queriesPage.ts:2 prefer-namespace-imports: Another import of this file reads as Queries, so this one takes its folder\'s name too: import * as CatalogQueries from "./catalog/queries". See docs/NAMING.md, Namespaces.',
		'src/stock/deleteDialog/index.ts:1 prefer-namespace-imports: No other export of this file reads as DeleteDialog, so the folder\'s name adds nothing: export * as DeleteDialog from "./component". See docs/NAMING.md, Namespaces.',
		'src/renamePage.ts:1 prefer-namespace-imports: Do not rename byId as inventoryById on import. Read the module as a namespace: import * as Queries from "#app/inventory/queries", then Queries.byId. See docs/NAMING.md, Namespaces.',
		'src/renamePage.ts:2 prefer-namespace-imports: Do not rename byId as teamById on import. Read the module as a namespace: import * as TeamSheet from "./access/teamSheet/component", then TeamSheet.byId. See docs/NAMING.md, Namespaces.',
		'src/dialogsPage.ts:2 prefer-namespace-imports: Do not rename DeleteDialog as InventoryDeleteDialog on import. Another import of this file reads as DeleteDialog, so read this one through its module, named with its folder: import * as InventoryDeleteDialog from "./inventory/deleteDialog/component". See docs/NAMING.md, Namespaces.',
		'src/dialogsPage.ts:3 prefer-namespace-imports: Do not rename DeleteDialog as Dialog on import. Another import of this file reads as DeleteDialog, so read this one through its module, named with its folder: import * as CatalogDeleteDialog from "./catalog/deleteDialog/component". See docs/NAMING.md, Namespaces.',
		"src/badge/component.ts:4 view-module-names: Count is a view function this view module exports. Effect UI's kit names a module's main view function after the module and starts each other one with it: Button.ts exports Button, and Dialog.ts exports DialogTrigger. Name it Badge if it is this module's main view function, or BadgeCount. See docs/NAMING.md, View functions.",
		"src/inventory/row.ts:6 view-module-names: Total is a view function this view module exports. Effect UI's kit names a module's main view function after the module and starts each other one with it: Button.ts exports Button, and Dialog.ts exports DialogTrigger. Name it Row if it is this module's main view function, or RowTotal. See docs/NAMING.md, View functions.",
	].sort(),
	"lint"
)
// A renamed barrel member that collides with nothing is imported by its own name.
fs.writeFileSync(
	path.join(importsRoot, "src/dialogsPage.ts"),
	`import { DeleteDialog as Dialog } from "./catalog/deleteDialog"\n\nexport const used = [Dialog]\n`
)
assert.deepEqual(
	lint(importsRoot, ["prefer-namespace-imports"]).filter((finding) => finding.startsWith("src/dialogsPage.ts")),
	[
		'src/dialogsPage.ts:1 prefer-namespace-imports: Do not rename DeleteDialog as Dialog on import. Import it by its own name: import { DeleteDialog } from "./catalog/deleteDialog". See docs/NAMING.md, Namespaces.',
	],
	"lint, a renamed barrel member"
)

// A view module in component.ts reads as its folder.
assert.equal(moduleNameOf("src/teamSheet/component.ts"), "TeamSheet", "moduleNameOf")

// check-program: a namespace module's exports repeat neither of its names, the namespace it asks for takes the folder
// only beside another import of the same name, and a component folder's component.ts may be imported by path.
const programFiles = {
	"architecture.config.ts": `export default {
	sourceRoots: ["src"],
	frontend: {
		app: "src",
		namespaceModules: [
			"src/inventory/queries.ts",
			"src/catalog/queries.ts",
			"src/stockNameDialog/component.ts",
			"src/api/client.ts",
			"src/billing/contract/index.ts",
		],
	},
	contexts: ["src/billing"],
	entryFiles: ["index.ts", "contract/index.ts"],
}
`,
	"src/billing/contract/index.ts": `export * as Invoice from "../domain/Invoice"\n`,
	"src/billing/domain/Invoice.ts": helper,
	"src/home/invoices.ts": `import * as Contract from "../billing/contract"\n\nexport const used = [Contract]\n`,
	"src/inventory/queries.ts": `export const inventoryQueriesFor = (id: string) => id\nexport const all = () => []\n`,
	"src/catalog/queries.ts": `export const queriesFor = (id: string) => id\nexport const byId = (id: string) => id\n`,
	"src/api/client.ts": `export const get = (id: string) => id\nexport const post = (id: string) => id\n`,
	// component.ts reads as its folder: StockNameDialogModel repeats it, Component and ComponentProps do not.
	"src/stockNameDialog/component.ts": `export const stockNameDialogModel = 1\nexport const Component = 2\nexport const ComponentProps = 3\n`,
	"src/page.ts": `import { all } from "./inventory/queries"
import { Component } from "./stockNameDialog/component"
import * as CatalogQueries from "./catalog/queries"
import * as ApiClient from "./api/client"

export const used = [all, Component, CatalogQueries, ApiClient]
`,
	// A slice's component.ts is public, as its index.ts is; its other modules are not.
	"src/catalog/deleteDialog/component.ts": `export const Component = 1\nexport const Model = 2\n`,
	"src/catalog/deleteDialog/confirm.ts": `export const confirm = 1\n`,
	"src/catalog/deleteDialog/index.ts": `export * as DeleteDialog from "./component"\n`,
	"src/home/page.ts": `import * as DeleteDialog from "../catalog/deleteDialog/component"
import * as Confirm from "../catalog/deleteDialog/confirm"

export const used = [DeleteDialog, Confirm]
`,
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
		'src/page.ts:2 concept-namespace: Read the StockNameDialog module through its namespace: import * as StockNameDialog from "./stockNameDialog/component", then StockNameDialog.member.',
		'src/page.ts:4 concept-namespace: No other import of this file reads as Client, so the folder\'s name adds nothing: import * as Client from "./api/client".',
		'src/home/invoices.ts:1 concept-namespace: A namespace takes its module\'s name: import * as Billing from "../billing/contract".',
		"src/stockNameDialog/component.ts:1 module-prefix: stockNameDialogModel repeats its module name (StockNameDialog); consumers read it through the namespace, so drop the prefix.",
		"src/home/page.ts:2 public-slice-import: Import src/catalog/deleteDialog's public entry instead of ../catalog/deleteDialog/confirm; path aliases and dynamic imports obey the same boundary.",
	].sort(),
	"check-program"
)

fs.rmSync(projects, { recursive: true, force: true })
process.stdout.write(
	"module names passed: a file doesn't repeat its folder's name nor take it whole, a component's component.ts reads as its folder, modules count their folder to be told apart, a namespace takes its folder only beside another import of its name, and a component with Scene, Story or Play tests has a folder of its own.\n"
)
