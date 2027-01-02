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
			const match = line.match(/ERROR \(#\d+\): ((?:src\/|architecture\.config).*)$/)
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

export const ${name} = Html.component({ name: "${name}" }).make({ view: (h) => h.div })
`
const view = (name) => `import type { Html } from "@effect/ui/html"

export const ${name} = <M>(h: Html.H<M>) => h.div
`
const helper = `export const byId = (id: string) => id\nexport const all = () => []\n`

// check-naming: a camelCase file never repeats its folder's name nor takes it whole, module names count the folder, and
// a test sits beside the module it tests.
const namingFiles = {
	"package.json": "{}",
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
	// A PascalCase file is named for its one export.
	"src/quality/QualityCycle.ts": `export class QualityCycle {}\n`,
	// A file named exactly like its folder names what it provides instead.
	"src/stockNameDialog/stockNameDialog.ts": helper,
	"src/rows/rows.ts": helper,
	"src/rows/rows.test.ts": helper,
	// Two files that differ by folder don't clash. Two that read the same with their folder do.
	"src/catalog/queries.ts": helper,
	"src/stock/queries.ts": helper,
	"src/inventory/partSearch.ts": helper,
	"src/inventoryPart/search.ts": helper,
	// A test of a kind covers the module of its name.
	"src/catalog/elementSearch.ts": helper,
	"src/catalog/elementSearch.scene.test.ts": helper,
	// A test named for its kind alone tests nothing: no module is named scene.ts.
	"src/partSheet/PartSheet.ts": helper,
	"src/partSheet/scene.test.ts": helper,
}
const namingRoot = write("naming", namingFiles)
const repeats = (file, renamed, own, namespace) =>
	`${file}: the file repeats its folder's name. Name it ${renamed}, which callers read as ${own}, or as ${namespace} beside another import of that name.`
assert.deepEqual(
	naming(namingRoot),
	[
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
		"src/partSheet/scene.test.ts: a test sits beside the module it tests, as scene.ts. Name it for that module.",
		"src/stockNameDialog/stockNameDialog.ts: the file repeats its folder's name. Name it for what it provides, as queries.ts for a module of queries.",
		"src/rows/rows.ts: the file repeats its folder's name. Name it for what it provides, as queries.ts for a module of queries.",
		"src/rows/rows.test.ts: the test repeats its folder's name. Name it for the module it tests, once that module is named for what it provides.",
	].sort(),
	"check-naming"
)

// check-naming in an Effect UI app: its root holds only its root files and folders, a module drawn with h is
// PascalCase, named for its main export and kept in the folders that hold them, and a page is <Name>Page.ts in the
// folder its route's path names.
const guide = "See docs/NAMING.md, Lay out an Effect UI app."
const layoutFiles = {
	"package.json": effectUiPackage,
	"architecture.config.ts": `export default {
	sourceRoots: ["src"],
	frontend: { app: "src", features: ["inventory", "catalog"] },
	naming: { orphanTests: ["src/story.test.ts"] },
}
`,
	"src/App.ts": component("App"),
	"src/App.scene.test.ts": helper,
	// A test of flows that cross pages may sit at the root too.
	"src/story.test.ts": helper,
	"src/routes.ts": `import { Route } from "@effect/ui"

export const AppRoute = Route.union({
	Home: Route.make("/"),
	Parts: Route.make("/parts"),
	Part: Route.make("/parts/:id"),
	NewPart: Route.make("/parts/new"),
	MyParts: Route.make("/my-parts"),
	NotFound: Route.make("/*"),
})
`,
	"src/entry.client.ts": helper,
	"src/entry.server.ts": helper,
	"src/entry.server.test.ts": helper,
	"src/styles.css": "body {}\n",
	// A module or another file at the root, and a folder no list names.
	"src/stray.ts": helper,
	"src/notes.md": "Notes\n",
	"src/view/Card.ts": view("Card"),
	// A feature keeps what it draws in its components/ folder, and its pure modules beside it.
	"src/inventory/stockRow.ts": view("StockRow"),
	"src/inventory/components/StockNameDialog.ts": component("StockNameDialog"),
	"src/inventory/components/StockNameDialog.scene.test.ts": helper,
	"src/inventory/components/partSheet.ts": component("PartSheet"),
	"src/inventory/components/Legend.ts": view("LegendItem"),
	"src/inventory/partCsv.ts": helper,
	"src/inventory/inventoryCsv.ts": helper,
	// A group folder of components/ keeps each file's full name.
	"src/components/form/formFields.ts": helper,
	"src/components/DeleteDialog.ts": component("DeleteDialog"),
	"src/catalog/deleteDialog/component.ts": component("DeleteDialog"),
	"src/catalog/deleteDialog/scene.test.ts": helper,
	"src/domain/Badge.ts": view("Badge"),
	"src/kit/Listbox.ts": component("Listbox"),
	// A module drawn with h named like its folder is told to take its PascalCase name, not a name for what it provides.
	"src/kit/menu/menu.ts": view("Menu"),
	// Pages mirror the URL, and a param segment gets no folder.
	"src/pages/HomePage.ts": component("HomePage"),
	"src/pages/parts/PartListPage.ts": component("PartListPage"),
	"src/pages/parts/PartPage.ts": component("PartPage"),
	"src/pages/parts/PartPage.scene.test.ts": helper,
	"src/pages/parts/new/NewPartPage.ts": component("NewPartPage"),
	"src/pages/myParts/MyPartsPage.ts": component("MyPartsPage"),
	"src/pages/parts/id/PartFilesPage.ts": component("PartFilesPage"),
	"src/pages/parts/partRows.ts": helper,
	"src/pages/parts/StockPage.ts": view("StockPage"),
}
const layoutRoot = write("layout", layoutFiles)
const drawn = (file, folder, target) =>
	`${file}: it draws with h, so it is PascalCase and named for its main export, as Effect UI names its components and views. Name it ${folder}/${target}.ts, export ${target} from it, and import it by name: import { ${target} } from "…". ${guide}`
const placed = (file, feature, target) =>
	`${file}: it draws with h, so it lives in ${feature === undefined ? "" : `src/${feature}/components/${target}.ts when only ${feature} uses it, `}components/ when several features or pages use it, or kit/ when it is unstyled and no feature owns it. ${guide}`
const rootFiles = "App.ts, routes.ts, navigation.ts, entry.*.ts, translations.ts, styles.css"
const rootFolders = "domain/, queries/, kit/, components/, pages/, api/, test/"
assert.deepEqual(
	naming(layoutRoot),
	[
		`src/stray.ts: the root of an Effect UI app holds only ${rootFiles}, their tests, and its folders. Move it into the folder that owns it: a feature's folder, components/, kit/, domain/ or queries/. ${guide}`,
		`src/notes.md: the root of an Effect UI app holds only ${rootFiles}, their tests, and its folders. Move it into the folder that owns it: a feature's folder, components/, kit/, domain/ or queries/. ${guide}`,
		`src/view/: the root of an Effect UI app holds only the folders ${rootFolders} and one folder per feature. List a feature's folder in frontend.features of architecture.config.ts, or move what it holds into those folders. ${guide}`,
		drawn("src/inventory/stockRow.ts", "src/inventory", "StockRow"),
		placed("src/inventory/stockRow.ts", "inventory", "StockRow"),
		drawn("src/inventory/components/partSheet.ts", "src/inventory/components", "PartSheet"),
		`src/inventory/components/Legend.ts: it draws with h, so it is named for its main export. Export Legend from it, or name the file for the component or view it exports. ${guide}`,
		repeats("src/inventory/inventoryCsv.ts", "src/inventory/csv.ts", "Csv", "InventoryCsv"),
		drawn("src/catalog/deleteDialog/component.ts", "src/catalog/deleteDialog", "DeleteDialog"),
		placed("src/catalog/deleteDialog/component.ts", "catalog", "DeleteDialog"),
		"src/catalog/deleteDialog/scene.test.ts: a test sits beside the module it tests, as scene.ts. Name it for that module.",
		placed("src/domain/Badge.ts", undefined, "Badge"),
		drawn("src/kit/menu/menu.ts", "src/kit/menu", "Menu"),
		`src/pages/parts/id/PartFilesPage.ts: a page sits in the folder its route's path names, one folder per static segment. No route of src/routes.ts names pages/parts/id/: a param segment gets no folder, as /parts/:id is pages/parts/. ${guide}`,
		`src/pages/parts/partRows.ts: pages/ holds one file per route, named for its page component, as PartPage.ts. Move what this module holds into the feature that uses it or into components/, so the page only puts its route's screen together. ${guide}`,
		"src/pages/parts/StockPage.ts: a page file makes its page component and exports it by its name, StockPage.",
	].sort(),
	"check-naming in an Effect UI app"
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
	"src/access/teamSheet/teamSheet.ts": helper,
	"src/catalog/deleteDialog/deleteDialog.ts": helper,
	"src/catalog/deleteDialog/index.ts": `export * as DeleteDialog from "./deleteDialog"\n`,
	"src/inventory/deleteDialog/deleteDialog.ts": helper,
	"src/inventory/deleteDialog/index.ts": `export * as DeleteDialog from "./deleteDialog"\n`,
	// A barrel exports a namespace by its module's own name.
	"src/stock/deleteDialog/deleteDialog.ts": helper,
	"src/stock/deleteDialog/index.ts": `export * as StockDeleteDialog from "./deleteDialog"\n`,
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
import { byId as teamById } from "./access/teamSheet/teamSheet"

export const used = [inventoryById, teamById]
`,
	// Two barrels export a DeleteDialog: the second comes in through its module, named with its folder.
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
	"src/dialogsByPath.ts": `import * as CatalogDeleteDialog from "./catalog/deleteDialog/deleteDialog"
import * as InventoryDeleteDialog from "./inventory/deleteDialog/deleteDialog"

export const used = [CatalogDeleteDialog, InventoryDeleteDialog]
`,
	// A component.ts, an older layout's name, reads as its folder in messages: the name check-naming asks it to take.
	"src/notePanel/component.ts": `import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"

export const Message = UiSchema.TaggedEnum({ Clicked: {} })
export const NotePanel = Html.component({ name: "NotePanel" }).make({ view: (h) => h.div })
`,
	// A view module may name its exports for its file or for its folder and file.
	"src/inventory/row.ts": `import type { Html } from "@effect/ui/html"

export const InventoryRow = <M>(h: Html.H<M>) => h.li
export const RowTotal = <M>(h: Html.H<M>) => h.span
export type InventoryRowTone = "Neutral"
export const Total = <M>(h: Html.H<M>) => h.span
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
		'src/stock/deleteDialog/index.ts:1 prefer-namespace-imports: No other export of this file reads as DeleteDialog, so the folder\'s name adds nothing: export * as DeleteDialog from "./deleteDialog". See docs/NAMING.md, Namespaces.',
		'src/renamePage.ts:1 prefer-namespace-imports: Do not rename byId as inventoryById on import. Read the module as a namespace: import * as Queries from "#app/inventory/queries", then Queries.byId. See docs/NAMING.md, Namespaces.',
		'src/renamePage.ts:2 prefer-namespace-imports: Do not rename byId as teamById on import. Read the module as a namespace: import * as TeamSheet from "./access/teamSheet/teamSheet", then TeamSheet.byId. See docs/NAMING.md, Namespaces.',
		'src/dialogsPage.ts:2 prefer-namespace-imports: Do not rename DeleteDialog as InventoryDeleteDialog on import. Another import of this file reads as DeleteDialog, so read this one through its module, named with its folder: import * as InventoryDeleteDialog from "./inventory/deleteDialog/deleteDialog". See docs/NAMING.md, Namespaces.',
		'src/dialogsPage.ts:3 prefer-namespace-imports: Do not rename DeleteDialog as Dialog on import. Another import of this file reads as DeleteDialog, so read this one through its module, named with its folder: import * as CatalogDeleteDialog from "./catalog/deleteDialog/deleteDialog". See docs/NAMING.md, Namespaces.',
		"src/notePanel/component.ts:4 view-module-names: Message is exported by a component module, which callers import by name, so it starts with the module's name NotePanel, as Effect UI's NoteEditor.ts exports NoteEditor, NoteEditorNoDeps and NoteEditorMessage. Name it NotePanelMessage. See docs/NAMING.md, Name a component or view module for what it draws.",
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

// An index.ts reads as its folder, and any other module as its file.
assert.equal(moduleNameOf("src/teamSheet/index.ts"), "TeamSheet", "moduleNameOf")
assert.equal(moduleNameOf("src/teamSheet/component.ts"), "Component", "moduleNameOf")

// check-program: a namespace module's exports repeat neither of its names, and the namespace it asks for takes the
// folder only beside another import of the same name.
const programFiles = {
	"architecture.config.ts": `export default {
	sourceRoots: ["src"],
	frontend: {
		app: "src",
		namespaceModules: [
			"src/inventory/queries.ts",
			"src/catalog/queries.ts",
			"src/stockNameDialog/stockNameDialog.ts",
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
	// A module reads as its file: StockNameDialogModel repeats it, Component and ComponentProps do not.
	"src/stockNameDialog/stockNameDialog.ts": `export const stockNameDialogModel = 1\nexport const Component = 2\nexport const ComponentProps = 3\n`,
	"src/page.ts": `import { all } from "./inventory/queries"
import { Component } from "./stockNameDialog/stockNameDialog"
import * as CatalogQueries from "./catalog/queries"
import * as ApiClient from "./api/client"

export const used = [all, Component, CatalogQueries, ApiClient]
`,
	// A slice's index.ts is public; its other modules are not.
	"src/catalog/deleteDialog/confirm.ts": `export const confirm = 1\n`,
	"src/catalog/deleteDialog/index.ts": `export * as Confirm from "./confirm"\n`,
	"src/home/page.ts": `import * as Confirm from "../catalog/deleteDialog/confirm"

export const used = [Confirm]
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
		'src/page.ts:2 concept-namespace: Read the stockNameDialog module through its namespace: import * as StockNameDialog from "./stockNameDialog/stockNameDialog", then StockNameDialog.member.',
		'src/page.ts:4 concept-namespace: No other import of this file reads as Client, so the folder\'s name adds nothing: import * as Client from "./api/client".',
		'src/home/invoices.ts:1 concept-namespace: A namespace takes its module\'s name: import * as Billing from "../billing/contract".',
		"src/stockNameDialog/stockNameDialog.ts:1 module-prefix: stockNameDialogModel repeats its module name (StockNameDialog); consumers read it through the namespace, so drop the prefix.",
		"src/home/page.ts:1 public-slice-import: Import src/catalog/deleteDialog's public entry instead of ../catalog/deleteDialog/confirm; path aliases and dynamic imports obey the same boundary.",
	].sort(),
	"check-program"
)

// check-program in an Effect UI app: domain imports only domain, queries import domain, queries, api and services, a
// feature never imports another feature's components, only App.ts imports pages, a page module makes only its page
// component, and a Query lives in queries/. A camelCase module of the app is a namespace without being listed.
const appFiles = {
	"package.json": effectUiPackage,
	"architecture.config.ts": `export default {
	sourceRoots: ["src"],
	frontend: { app: "src", features: ["inventory", "catalog"] },
}
`,
	"src/App.ts": `import { HomePage } from "./pages/HomePage"
import { PartPage } from "./pages/parts/PartPage"

export const pages = [HomePage, PartPage]
`,
	"src/domain/Part.ts": `import type { StockRow } from "../inventory/components/StockRow"
import * as Tags from "./Tags"

export type Row = StockRow
export const tags = Tags.all
export const make = (id: string) => ({ id })
`,
	"src/domain/Tags.ts": `export const all = ["parts"]\nexport const first = "parts"\n`,
	"src/inventory/components/StockRow.ts": `import type { Html } from "@effect/ui/html"
import { pause } from "../../kit/typingPause"
import { downloadBlob } from "../../kit/downloadBlob"

export const StockRow = <M>(h: Html.H<M>) => h.li.children(pause(), downloadBlob())
`,
	// A feature imports its own components.
	"src/inventory/components/StockList.ts": `import type { Html } from "@effect/ui/html"
import { StockRow } from "./StockRow"

export const StockList = <M>(h: Html.H<M>) => h.ul.children(StockRow(h))
`,
	"src/inventory/stockNames.ts": `export const first = (names: ReadonlyArray<string>) => names[0]\nexport const last = (names: ReadonlyArray<string>) => names.at(-1)\n`,
	"src/routes.ts": `export const AppRoute = { Home: "/" }\n`,
	"src/components/Legend.ts": `import type { Html } from "@effect/ui/html"
import { StockRow } from "../inventory/components/StockRow"

export const Legend = <M>(h: Html.H<M>) => StockRow(h)
`,
	"src/inventory/services/Stocks.ts": `export const list = () => []\nexport const get = (id: string) => id\n`,
	"src/api/client.ts": `export const get = (id: string) => id\nexport const post = (id: string) => id\n`,
	"src/kit/typingPause.ts": `export const pause = () => "pause"\nexport const resume = () => "resume"\n`,
	"src/kit/downloadBlob.ts": `export const downloadBlob = () => "blob"\n`,
	"src/queries/inventoryQueries.ts": `import { Query } from "@effect/ui"
import { StockRow } from "../inventory/components/StockRow"
import * as Stocks from "../inventory/services/Stocks"
import * as Client from "../api/client"
import * as Tags from "../domain/Tags"
import * as StockNames from "../inventory/stockNames"
import { AppRoute } from "../routes"

export class ListStocks extends Query.Service<ListStocks>()("ListStocks", {}) {}
export const used = [StockRow, Stocks, Client, Tags, StockNames, AppRoute]
`,
	"src/catalog/components/ElementSheet.ts": `import { Html } from "@effect/ui/html"
import { StockRow } from "../../inventory/components/StockRow"
import type { PartPage } from "../../pages/parts/PartPage"

export type ElementSheetPage = typeof PartPage
export const ElementSheet = Html.component({ name: "ElementSheet" }).make({ view: (h) => StockRow(h) })
`,
	"src/catalog/elementQueries.ts": `import * as Ui from "@effect/ui"

export class GetElement extends Ui.Query.Service<GetElement>()("GetElement", {}) {}
`,
	"src/pages/HomePage.ts": `import { Html } from "@effect/ui/html"

export const HomePage = Html.component({ name: "HomePage" }).make({ view: (h) => h.div })
`,
	"src/pages/parts/PartPage.ts": `import { Component } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { HomePage } from "../HomePage"

const Row = <M>(h: Html.H<M>) => h.li
const Legend = Html.component({ name: "Legend" }).make({ view: (h) => h.p })
export const PartPageNoDeps = Html.component({ name: "PartPage" }).make({ view: (h) => h.div.children(Row(h), Legend(h), HomePage(h)) })
export const PartPage = PartPageNoDeps.pipe(Component.provide())
`,
	"src/pages/parts/PartPage.scene.test.ts": `import { PartPage } from "./PartPage"
import { HomePage } from "../HomePage"
import { parts } from "../../test/partFixtures"

export const scenes = [PartPage, HomePage, parts]
`,
	// A test helper is read by name: test/ holds no namespaces.
	"src/test/partFixtures.ts": `export const parts = []\nexport const stocks = []\n`,
}
const appRoot = write("app", appFiles)
const layoutGuide = "See docs/NAMING.md, Lay out an Effect UI app."
assert.deepEqual(
	auditProgram(appRoot, await loadConfig(appRoot))
		.map((finding) => `${finding.file}:${finding.line} ${finding.rule}: ${finding.message}`)
		.sort(),
	[
		`src/domain/Part.ts:1 domain-import: domain/ holds the Schemas, pure functions and Query tags every feature shares, so it imports packages and other domain modules only, never ../inventory/components/StockRow. ${layoutGuide}`,
		'src/inventory/components/StockRow.ts:2 concept-namespace: Read the typingPause module through its namespace: import * as TypingPause from "../../kit/typingPause", then TypingPause.member.',
		`src/queries/inventoryQueries.ts:2 query-import: A query imports domain/, routes.ts, services and the pure modules of features, never a module drawn with h, as ../inventory/components/StockRow. Pages and components import queries, not the other way round. ${layoutGuide}`,
		`src/components/Legend.ts:2 feature-components-import: components/ holds what several features share, so it never imports a feature's components, as ../inventory/components/StockRow. Move that component to components/ too, or let a page put the two together. ${layoutGuide}`,
		`src/catalog/components/ElementSheet.ts:2 feature-components-import: catalog/ never imports another feature's components, as ../../inventory/components/StockRow. Move a component two features use to components/, or let a page put the two features' components together. ${layoutGuide}`,
		`src/catalog/components/ElementSheet.ts:3 page-import: Only App.ts imports pages, so ../../pages/parts/PartPage stays out of this module. Link to a page through routes.ts instead. ${layoutGuide}`,
		`src/catalog/elementQueries.ts:3 query-placement: Define each Query in queries/, one module per feature, as queries/catalogQueries.ts, wherever it is read: pages, components and server rendering all read queries. ${layoutGuide}`,
		`src/pages/parts/PartPage.ts:3 page-import: A page never imports another page, as ../HomePage. Move what both use into the feature that owns it or into components/. ${layoutGuide}`,
		`src/pages/parts/PartPage.ts:5 page-module: Row is a view function this page module declares. A page module makes only its page component, PartPage: move Row to the components/ folder of the feature that uses it, or to components/. ${layoutGuide}`,
		`src/pages/parts/PartPage.ts:6 page-module: Legend is a component this page module makes. A page module makes only its page component, PartPage, and PartPageNoDeps without its Layers. Move Legend to the components/ folder of the feature that uses it, or to components/. ${layoutGuide}`,
	].sort(),
	"check-program in an Effect UI app"
)

// frontend.featuresFolder keeps every feature in one root folder, as features/inventory. The feature rules hold inside
// it: what a feature draws sits in its components/, no feature imports another's components, and queries import none.
const featuresRoot = write("features", {
	"package.json": effectUiPackage,
	"architecture.config.ts": `export default {
	sourceRoots: ["src"],
	frontend: { app: "src", featuresFolder: "features" },
}
`,
	"src/App.ts": component("App"),
	"src/routes.ts": `export const AppRoute = { Home: "/" }\n`,
	"src/features/inventory/stockRow.ts": view("StockRow"),
	"src/features/inventory/components/StockRow.ts": `import type { Html } from "@effect/ui/html"

export const StockRow = <M>(h: Html.H<M>) => h.li
`,
	"src/features/catalog/components/ElementSheet.ts": `import type { Html } from "@effect/ui/html"
import { StockRow } from "../../inventory/components/StockRow"

export const ElementSheet = <M>(h: Html.H<M>) => StockRow(h)
`,
	"src/queries/inventoryQueries.ts": `import { StockRow } from "../features/inventory/components/StockRow"

export const used = [StockRow]
`,
})
assert.deepEqual(
	naming(featuresRoot),
	[
		drawn("src/features/inventory/stockRow.ts", "src/features/inventory", "StockRow"),
		`src/features/inventory/stockRow.ts: it draws with h, so it lives in src/features/inventory/components/StockRow.ts when only inventory uses it, components/ when several features or pages use it, or kit/ when it is unstyled and no feature owns it. ${guide}`,
	].sort(),
	"check-naming with a features folder"
)
assert.deepEqual(
	auditProgram(featuresRoot, await loadConfig(featuresRoot))
		.map((finding) => `${finding.file}:${finding.line} ${finding.rule}: ${finding.message}`)
		.sort(),
	[
		`src/features/catalog/components/ElementSheet.ts:2 feature-components-import: catalog/ never imports another feature's components, as ../../inventory/components/StockRow. Move a component two features use to components/, or let a page put the two features' components together. ${layoutGuide}`,
		`src/queries/inventoryQueries.ts:1 query-import: A query imports domain/, routes.ts, services and the pure modules of features, never a module drawn with h, as ../features/inventory/components/StockRow. Pages and components import queries, not the other way round. ${layoutGuide}`,
	].sort(),
	"check-program with a features folder"
)

// frontend.featuresShareComponents lets a feature import the components of another one. components/ still may not.
const sharingRoot = write("sharing-features", {
	"package.json": effectUiPackage,
	"architecture.config.ts": `export default {
	sourceRoots: ["src"],
	frontend: { app: "src", featuresFolder: "features", featuresShareComponents: true },
}
`,
	"src/App.ts": component("App"),
	"src/routes.ts": `export const AppRoute = { Home: "/" }\n`,
	"src/features/inventory/components/StockRow.ts": `import type { Html } from "@effect/ui/html"

export const StockRow = <M>(h: Html.H<M>) => h.li
`,
	"src/features/catalog/components/ElementSheet.ts": `import type { Html } from "@effect/ui/html"
import { StockRow } from "../../inventory/components/StockRow"

export const ElementSheet = <M>(h: Html.H<M>) => StockRow(h)
`,
	"src/components/Toolbar.ts": `import type { Html } from "@effect/ui/html"
import { StockRow } from "../features/inventory/components/StockRow"

export const Toolbar = <M>(h: Html.H<M>) => StockRow(h)
`,
})
assert.deepEqual(
	auditProgram(sharingRoot, await loadConfig(sharingRoot)).map(
		(finding) => `${finding.file}:${finding.line} ${finding.rule}: ${finding.message}`
	),
	[
		`src/components/Toolbar.ts:2 feature-components-import: components/ holds what several features share, so it never imports a feature's components, as ../features/inventory/components/StockRow. Move that component to components/ too, or let a page put the two together. ${layoutGuide}`,
	],
	"check-program with features that share components"
)

// frontend.slices lays the app out in slices: every root folder that isn't a fixed one is a slice, its name hyphenated, and
// it holds only services/, queries/, presentation/ and components/. Each query sits in its slice, domain/ holds one folder per slice,
// and a page folder is the URL's own. This app reads Effect UI from effect/ui, so the config names the framework.
const coreComponent = (name) => component(name).replace("@effect/ui/html", "effect/ui/html")
const slicesRoot = write("slices", {
	"package.json": "{}",
	"architecture.config.ts": `export default {
	sourceRoots: ["src"],
	frontend: { app: "src", framework: "effect-ui", slices: true, partModules: ["src/components/*Parts.ts"] },
}
`,
	"src/App.ts": coreComponent("App"),
	"src/routes.ts": `import { Route } from "effect/ui"

export const AppRoute = [Route.make("/stock-moves"), Route.make("/stock-moves/:id")]
`,
	"src/domain/stock-moves/moveLimits.ts": helper,
	"src/domain/orderTotals.ts": helper,
	"src/stock-moves/queries/GetMove.ts": `import { Query } from "effect/ui"
import { MoveRow } from "../components/MoveRow"

export class GetMove extends Query.Service<GetMove>()("GetMove", { row: MoveRow }) {}
`,
	"src/stock-moves/components/MoveRow.ts": `import type { Html } from "effect/ui/html"

export const MoveRow = <M>(h: Html.H<M>) => h.li
`,
	"src/stock-moves/components/ListMoves.ts": `import { Query } from "effect/ui"

export class ListMoves extends Query.Service<ListMoves>()("ListMoves", {}) {}
`,
	"src/stock-moves/moveNames.ts": helper,
	"src/stock-moves/forms/moveForm.ts": helper,
	"src/stockNotes/services/noteClient.ts": helper,
	// Slices import each other, and components/ imports them.
	"src/orders/components/OrderSheet.ts": `import type { Html } from "effect/ui/html"
import { MoveRow } from "../../stock-moves/components/MoveRow"

export const OrderSheet = <M>(h: Html.H<M>) => MoveRow(h)
`,
	"src/components/Toolbar.ts": `import type { Html } from "effect/ui/html"
import { MoveRow } from "../stock-moves/components/MoveRow"

export const Toolbar = <M>(h: Html.H<M>) => MoveRow(h)
`,
	// The parts of one control are read as a namespace, so they keep their short names and their camelCase file.
	"src/components/dialogParts.ts": `import type { Html } from "effect/ui/html"

export const Title = <M>(h: Html.H<M>) => h.h2
export const Footer = <M>(h: Html.H<M>) => h.footer
`,
	// What only one page uses sits beside it.
	"src/pages/stock-moves/StockMovePage.ts": `import * as MoveCsv from "./moveCsv"
import { Html } from "effect/ui/html"

export const StockMovePage = Html.component({ name: "StockMovePage" }).make({ view: (h) => h.div, all: MoveCsv.all })
`,
	"src/pages/stock-moves/moveCsv.ts": helper,
	"src/pages/stock-moves/archive/moveArchive.ts": helper,
	"src/pages/stockMoves/StockMoveListPage.ts": coreComponent("StockMoveListPage"),
})
assert.deepEqual(
	naming(slicesRoot),
	[
		`src/domain/orderTotals.ts: domain/ holds only folders, one per slice. Move the module into the folder of the type it describes, as domain/parts/. ${guide}`,
		`src/pages/stock-moves/archive/moveArchive.ts: a module in pages/ that is no page sits beside the page that uses it. Move it into that page's folder, or into the slice of the type it is about. ${guide}`,
		`src/pages/stockMoves/StockMoveListPage.ts: "stockMoves" is a folder of an app laid out in slices, so it takes lowercase words joined with hyphens, as the URL does. ${guide}`,
		`src/pages/stockMoves/StockMoveListPage.ts: a page sits in the folder its route's path names, one folder per static segment. No route of src/routes.ts names pages/stockMoves/: a param segment gets no folder, as /parts/:id is pages/parts/. ${guide}`,
		`src/stock-moves/forms/moveForm.ts: a slice holds only services/, queries/, presentation/, components/. Move what is pure to domain/stock-moves/, and keep any other module beside the file that uses it. ${guide}`,
		`src/stock-moves/moveNames.ts: a slice holds only services/, queries/, presentation/, components/. Move what is pure to domain/stock-moves/, and keep any other module beside the file that uses it. ${guide}`,
		`src/stockNotes/: a slice takes its domain type's name in lowercase words joined with hyphens, as work-orders/. ${guide}`,
		`src/stockNotes/services/noteClient.ts: "stockNotes" is a folder of an app laid out in slices, so it takes lowercase words joined with hyphens, as the URL does. ${guide}`,
	].sort(),
	"check-naming in slices"
)
assert.deepEqual(
	auditProgram(slicesRoot, await loadConfig(slicesRoot))
		.map((finding) => `${finding.file}:${finding.line} ${finding.rule}: ${finding.message}`)
		.sort(),
	[
		`src/stock-moves/components/ListMoves.ts:3 query-placement: Define each Query in a file of its own, in the queries/ of the slice whose type it returns, as parts/queries/GetPart.ts. ${layoutGuide}`,
		`src/stock-moves/queries/GetMove.ts:2 query-import: A query imports domain/, routes.ts, services and the pure modules of features, never a module drawn with h, as ../components/MoveRow. Pages and components import queries, not the other way round. ${layoutGuide}`,
	].sort(),
	"check-program in slices"
)

// A list in frontend.slices names every slice, so any other folder fails. The imports go one way: kit/ and the pure
// folders know nothing of the app, server/ reads services, and a slice uses only the components that use no slice.
const boundariesRoot = write("slice-boundaries", {
	"package.json": "{}",
	"architecture.config.ts": `export default {
	sourceRoots: ["src", "shared"],
	frontend: {
		app: "src",
		framework: "effect-ui",
		slices: ["orders", "stock-moves"],
		rootFolders: ["domain", "texts", "presentation", "components", "kit", "pages", "server", "test"],
		pureFolders: ["texts"],
	},
}
`,
	"shared/money.ts": helper,
	"src/App.ts": `${coreComponent("App")}
export const lazyPages = [
	() => import("./pages/orders/OrderListPage"),
	() => import("./orders/components/OrderRow"),
]
`,
	"src/pages/orders/OrderListPage.ts": coreComponent("OrderListPage"),
	"src/orders/components/OrderRow.ts": coreComponent("OrderRow"),
	"src/components/date-field/DateField.ts": `import type { Html } from "effect/ui/html"
import * as FieldDays from "./fieldDays"

export const DateField = <M>(h: Html.H<M>) => h.div.children(FieldDays.all)
`,
	"src/components/date-field/fieldDays.ts": helper,
	"src/components/form-fields/TextField.ts": coreComponent("TextField"),
	"src/components/form-fields/NumberField.ts": coreComponent("NumberField"),
	"src/orders/components/order-views/OrderCard.ts": `import type { Html } from "effect/ui/html"
import * as CardTotals from "./cardTotals"

export const OrderCard = <M>(h: Html.H<M>) => h.div.children(CardTotals.all)
`,
	"src/orders/components/order-views/cardTotals.ts": helper,
	"src/orders/components/order-views/OrderBadge.ts": coreComponent("OrderBadge"),
	"src/entry.client.ts": `import { App } from "./App"

export const all = [App]
`,
	"src/routes.ts": `import { Route } from "effect/ui"

export const AppRoute = [Route.make("/orders")]
`,
	"src/gadgets/services/gadgetClient.ts": helper,
	"src/domain/orders/orderTotals.ts": helper,
	"src/texts/orders/orderTexts.ts": `import * as OrderTotals from "../../domain/orders/orderTotals"
import * as OrderClient from "../../orders/services/orderClient"

export const all = [OrderTotals.all, OrderClient.all]
`,
	"src/kit/Label.ts": `import type { Html } from "effect/ui/html"
import * as OrderTotals from "../domain/orders/orderTotals"
import * as Money from "../../shared/money"
import * as Casing from "./casing"

export const Label = <M>(h: Html.H<M>) => h.span.children(OrderTotals.all, Money.all, Casing.all)
`,
	"src/kit/casing.ts": helper,
	"src/kit/Badge.ts": `import type { Html } from "effect/ui/html"

export const Badge = <M>(h: Html.H<M>) => h.span.class("rounded")
`,
	"src/kit/Mark.ts": `import type { Html } from "effect/ui/html"

export const Mark = <M>(h: Html.H<M>) => [h.svg.attr("class", "size-4"), h.svg.attrs({ class: "size-4" }), h.svg.attr("role", "img")]
`,
	"src/kit/Gap.ts": `import type { Html } from "effect/ui/html"

export const Gap = <M>(h: Html.H<M>) => h.span.attrs({ role: "none" })
`,
	"src/components/ui/look.ts": helper,
	"src/components/ui/Button.ts": `import type { Html } from "effect/ui/html"
import * as Casing from "../../kit/casing"
import * as Look from "./look"
import * as OrderTotals from "../../domain/orders/orderTotals"
import { Notice } from "../Notice"

export const Button = <M>(h: Html.H<M>) => h.button.class("rounded").children(Casing.all, Look.all, OrderTotals.all, Notice)
`,
	"src/components/ui/charts/BarChart.ts": coreComponent("BarChart"),
	"src/components/ui/charts/LineChart.ts": coreComponent("LineChart"),
	"src/orders/services/orderClient.ts": helper,
	"src/presentation/fieldErrors.ts": helper,
	"src/orders/presentation/orderNotices.ts": `import * as FieldErrors from "../../presentation/fieldErrors"
import * as Look from "../../components/ui/look"
import type { OrderRow } from "../components/OrderRow"

export type Row = typeof OrderRow
export const all = [FieldErrors.all, Look.all]
`,
	"src/orders/presentation/orderForm.ts": `import { Command } from "effect/ui"
import { OrderRow } from "../components/OrderRow"

export const SaveOrder = Command.make("SaveOrder", {})
export const all = [OrderRow]
`,
	"src/orders/presentation/OrderTitle.ts": coreComponent("OrderTitle"),
	"src/orders/components/orderLabels.ts": helper,
	"src/orders/components/OrderLine.ts": `import type { Html } from "effect/ui/html"
import * as OrderLabels from "./orderLabels"

export const OrderLine = <M>(h: Html.H<M>) => h.div.children(OrderLabels.all)
`,
	"src/stock-moves/components/MoveLine.ts": `import type { Html } from "effect/ui/html"
import * as OrderLabels from "../../orders/components/orderLabels"
import * as OrderNotices from "../../orders/presentation/orderNotices"

export const MoveLine = <M>(h: Html.H<M>) => h.div.children(OrderLabels.all, OrderNotices.all)
`,
	"src/orders/queries/GetOrder.ts": `import { Query } from "effect/ui"

export class GetOrder extends Query.Service<GetOrder>()("GetOrder", {}) {}

export class ListOrders extends Query.Service<ListOrders>()("ListOrders", {}) {}
`,
	"src/server/renderPage.ts": `import { AppRoute } from "../routes"
import * as OrderClient from "../orders/services/orderClient"
import { GetOrder } from "../orders/queries/GetOrder"
import { Label } from "../kit/Label"

export const all = [AppRoute, OrderClient.all, GetOrder, Label]
`,
	"src/components/OrderPicker.ts": `import type { Html } from "effect/ui/html"
import { PickerList } from "./PickerList"

export const OrderPicker = <M>(h: Html.H<M>) => PickerList(h)
`,
	"src/components/PickerList.ts": `import type { Html } from "effect/ui/html"
import { GetOrder } from "../orders/queries/GetOrder"

export const PickerList = <M>(h: Html.H<M>) => h.ul.children(GetOrder)
`,
	"src/components/Notice.ts": `import type { Html } from "effect/ui/html"
import * as OrderTexts from "../texts/orders/orderTexts"

export const Notice = <M>(h: Html.H<M>) => h.p.children(OrderTexts.all)
`,
	"src/stock-moves/components/MoveSheet.ts": `import type { Html } from "effect/ui/html"
import { App } from "../../App"
import { Notice } from "../../components/Notice"
import { OrderPicker } from "../../components/OrderPicker"

export const MoveSheet = <M>(h: Html.H<M>) => h.div.children(App, Notice(h), OrderPicker(h))
`,
})
assert.deepEqual(
	naming(boundariesRoot),
	[
		`src/gadgets/: no slice is named gadgets. List it in frontend.slices of architecture.config.ts if it is a domain type of its own, or move what it holds into the slice of the type it is about. ${guide}`,
		`src/orders/presentation/OrderTitle.ts: it draws with h, so it lives in src/orders/components/OrderTitle.ts when only orders uses it, components/ when several features or pages use it, or kit/ when it is unstyled and no feature owns it. ${guide}`,
	],
	"check-naming with the slices listed"
)
assert.deepEqual(
	auditProgram(boundariesRoot, await loadConfig(boundariesRoot))
		.map((finding) => `${finding.file}:${finding.line} ${finding.rule}`)
		.sort(),
	[
		"src/App.ts:7 route-page",
		"src/components/form-fields/NumberField.ts:1 component-folder",
		"src/components/ui/Button.ts:4 styled-import",
		"src/components/ui/Button.ts:5 styled-import",
		"src/components/ui/charts/BarChart.ts:1 component-folder",
		"src/kit/Badge.ts:3 kit-style",
		"src/kit/Label.ts:2 kit-import",
		"src/kit/Label.ts:3 kit-import",
		"src/kit/Mark.ts:3 kit-style",
		"src/orders/components/order-views/cardTotals.ts:1 component-folder",
		"src/orders/presentation/OrderTitle.ts:1 presentation-module",
		"src/orders/presentation/orderForm.ts:2 presentation-import",
		"src/orders/presentation/orderForm.ts:4 presentation-module",
		"src/orders/queries/GetOrder.ts:5 query-placement",
		"src/server/renderPage.ts:3 server-import",
		"src/server/renderPage.ts:4 server-import",
		"src/stock-moves/components/MoveLine.ts:2 component-logic",
		"src/stock-moves/components/MoveSheet.ts:2 app-import",
		"src/stock-moves/components/MoveSheet.ts:4 slice-component-import",
		"src/texts/orders/orderTexts.ts:2 pure-folder-import",
	],
	"check-program with the slices listed"
)

// An app whose Effect UI no package.json names would skip every check above, so check-naming says so.
const undetectedRoot = write("undetected", {
	"package.json": "{}",
	"architecture.config.ts": `export default { sourceRoots: ["src"], frontend: { app: "src" } }
`,
	"src/App.ts": coreComponent("App"),
})
assert.deepEqual(
	naming(undetectedRoot),
	[
		`architecture.config.ts: src/App.ts imports Effect UI, but no package.json of the app depends on @effect/ui, so nothing checks the app's layout. Set frontend.framework to "effect-ui". ${guide}`,
	],
	"check-naming with Effect UI undetected"
)

fs.rmSync(projects, { recursive: true, force: true })
process.stdout.write(
	"module names passed: a file doesn't repeat its folder's name nor take it whole, modules count their folder to be told apart, a namespace takes its folder only beside another import of its name, and an Effect UI app keeps its layout: its root's allowlist, PascalCase modules drawn with h in the folders that hold them, pages that mirror the URL and make only their page, the import directions, queries in queries/, features in a features folder, and slices, listed or not, with the imports that go one way.\n"
)
