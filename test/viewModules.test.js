import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const packageRoot = path.resolve(import.meta.dirname, "..")
const oxlint = path.join(packageRoot, "node_modules/oxlint/bin/oxlint")
const projects = fs.mkdtempSync(path.join(os.tmpdir(), "effect-domain-view-modules-"))

/**
 * Writes a project with `files` and a `.oxlintrc.json` that turns on only `rules`, lints it, and returns each finding
 * as `file:line rule`.
 */
function lint(name, rules, files) {
	const root = path.join(projects, name)
	const config = {
		jsPlugins: [path.join(packageRoot, "lint/index.js")],
		categories: { correctness: "off" },
		rules: Object.fromEntries(rules.map((rule) => [`effect-domain/${rule}`, "error"])),
	}
	const tsconfig = { compilerOptions: { module: "ESNext", moduleResolution: "Bundler", strict: true } }
	const all = { ".oxlintrc.json": JSON.stringify(config), "tsconfig.json": JSON.stringify(tsconfig), ...files }
	for (const [file, content] of Object.entries(all)) {
		fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
		fs.writeFileSync(path.join(root, file), content)
	}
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
				`${diagnostic.filename}:${diagnostic.labels[0].span.line} ${diagnostic.code.replace(/^.*\((.+)\)$/, "$1")}`
		)
		.sort()
}

/** The lines of `files` whose comment holds `marker`, as `file:line rule`, sorted like `lint`. */
const marked = (files, marker, rule) =>
	Object.entries(files)
		.flatMap(([file, content]) =>
			content
				.split("\n")
				.flatMap((text, index) => (text.includes(marker) ? [`${file}:${index + 1} ${rule}`] : []))
		)
		.sort()

const effectUiPackage = JSON.stringify({ dependencies: { "@effect/ui": "0.0.0" } })
const config = `export default { frontend: { app: "src" } }\n`

// Each export of a view module carries the module's name. view-module-names reports each line that ends in `// fails`.
const names = {
	"src/view/button.ts": `import type { Html } from "@effect/ui/html"

export type ButtonIconSize = "Small" | "Large"
export interface ButtonProps { readonly label: string }
export const toButtonIconClassName = (size: ButtonIconSize) => \`icon-\${size}\`
export const Button = <M>(h: Html.H<M>, props: ButtonProps) => h.button.children(props.label)
export const ButtonLink = <M>(h: Html.H<M>) => h.a
export function ButtonGroup<M>(h: Html.H<M>) { return h.div }
export type IconSize = "Small" // fails
export const toClassName = (size: IconSize) => size // fails
export const Link = <M>(h: Html.H<M>) => h.a // fails
export const Buttons = <M>(h: Html.H<M>) => h.div // fails
export const linkView = <M>(h: Html.H<M>) => h.a
const Inner = <M>(h: Html.H<M>) => h.span
const Icon = <M>(h: Html.H<M>) => h.i
export { Icon as ButtonIcon }
export { Inner } // fails
`,
	// A component module names its component, its exported view functions and its Schemas for the module. Its
	// Commands keep their own names.
	"src/order/summary.ts": `import { Command, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"

export const Row = <M>(h: Html.H<M>) => h.li // fails
export const SummaryRow = <M>(h: Html.H<M>) => h.li
export const SummaryMessage = UiSchema.TaggedEnum({ ClickedRow: {} })
export const Message = UiSchema.TaggedEnum({ ClickedRow: {} }) // fails
export class SaveSummary extends Command.Service<SaveSummary>()("order/SaveSummary", {}) {}
export const SummaryNoDeps = Html.component({ name: "Summary" }).make({ view: (h) => h.div })
export const Summary = SummaryNoDeps
`,
	"src/order/total.ts": `import { Html } from "@effect/ui/html"

export const Component = Html.component({ name: "Total" }).make({ view: (h) => h.div }) // fails
`,
	// The same holds for a component made through a namespace of Effect UI's package entry.
	"src/order/picker.ts": `import * as Ui from "@effect/ui"
import type { Html } from "@effect/ui/html"

export const Row = <M>(h: Html.H<M>) => h.li // fails
export const Picker = Ui.Component.make({ view: (h: Html.H<unknown>) => h.div })
`,
	"src/order/note.ts": `import * as UiHtml from "@effect/ui/html"

export const Line = <M>(h: UiHtml.Html.H<M>) => h.p // fails
export const Note = UiHtml.Html.component({ name: "Note" }).make({ view: (h) => h.div })
`,
	// A view builder read through a namespace of the package entry makes a view module.
	"src/view/badge.ts": `import type * as Ui from "@effect/ui"
import type * as UiHtml from "@effect/ui/html"

export const Badge = (h: Ui.View.Helper<unknown, unknown>) => h
export const BadgeDot = (h: Ui.View.WithTags<unknown>) => h
export const Dot = <M>(h: UiHtml.Html.H<M>) => h.span // fails
`,
	// A module without a view function is no view module either.
	"src/order/format.ts": `export const formatTotal = (total: number) => total.toFixed(2)\n`,
}
const nameFindings = lint("names", ["view-module-names"], {
	"package.json": effectUiPackage,
	"architecture.config.ts": config,
	...names,
})
assert.deepEqual(nameFindings, marked(names, "// fails", "view-module-names"), "view-module-names")

// Imports and re-exports. `[on]` marks a line reported for an Effect UI frontend, `[off]` one reported without it.
const imports = {
	"src/view/button.ts": `import type { Html } from "@effect/ui/html"

export const Button = <M>(h: Html.H<M>) => h.button
export const ButtonLink = <M>(h: Html.H<M>) => h.a
`,
	"src/view/card.ts": `import type { Html } from "@effect/ui/html"

export const Card = <M>(h: Html.H<M>) => h.section
`,
	"src/view/tone.ts": `export const tones = ["Neutral", "Warning"]\n`,
	"src/view/index.ts": `export * from "./button" // [off]
export { Card } from "./card"
export * as Tone from "./tone"
export * as CardModule from "./card" // [on] [off]
export { Card as Panel } from "./card" // [on] [off]
`,
	"src/order/index.ts": `export * from "./total" // [on] [off]\n`,
	// A barrel that re-exports another barrel's view functions by name.
	"src/shared/index.ts": `export { Button, Card as SharedCard } from "../view" // [on] [off]\n`,
	// Two barrels that re-export each other. Each one re-exports the view module card.ts, whichever is read first.
	"src/cycle/first/index.ts": `export * from "../second" // [on] [off]
export * from "../../view/card" // [off]
`,
	"src/cycle/second/index.ts": `export * from "../first" // [on] [off]\n`,
	"src/order/total.ts": `export const formatTotal = (total: number) => total.toFixed(2)\n`,
	// A component module is imported by name, as a view module is.
	"src/order/sheet.ts": `import { Html } from "@effect/ui/html"

export const Sheet = Html.component({ name: "Sheet" }).make({ view: (h) => h.div })
`,
	"src/page/sheets.ts": `import * as OrderSheet from "../order/sheet" // [on]
import { Sheet } from "../order/sheet"

export const parts = [OrderSheet, Sheet]
`,
	"src/page/home.ts": `import { Button, ButtonLink as Link } from "../view/button" // [on] [off]
import * as Card from "../view/card" // [on]
import type * as Buttons from "../view/button" // [on] [off]
import { tones as allTones } from "../view/tone" // [on] [off]
import { Card as CardView } from "../view" // [on] [off]
import { ButtonLink } from "../view"
import { Card as CardPart } from "#view/card" // [on] [off]
import * as Views from "../view" // [on] [off]
import { Tone as Tones } from "../view" // [on] [off]
import * as Order from "../order"
import * as Shared from "../shared" // [on]
import { SharedCard as SharedPart } from "../shared" // [on] [off]
import * as First from "../cycle/first" // [on]
import * as Second from "../cycle/second" // [on]

export const parts = [Button, Link, Card, allTones, CardView, ButtonLink, CardPart, Views, Tones, Order, Shared]
export const sharedParts = [SharedPart, First, Second]
export type Parts = Buttons.Button
`,
}
const packageImports = { "#view/*": "./src/view/*.ts" }
const importRules = ["view-module-named-imports", "prefer-namespace-imports", "no-leaf-reexports"]
/**
 * Which rule reports each marked line. A view module, and a barrel's view functions, are the new rule's. Any other
 * module is the older rules'.
 */
const ruleOf = (line, effectUi) => {
	if (line.includes("export * from")) return "no-leaf-reexports"
	if (effectUi && !/tone/i.test(line)) return "view-module-named-imports"
	return "prefer-namespace-imports"
}
const expected = (marker, effectUi) =>
	Object.entries(imports)
		.flatMap(([file, content]) =>
			content
				.split("\n")
				.flatMap((text, index) =>
					text.includes(marker) ? [`${file}:${index + 1} ${ruleOf(text, effectUi)}`] : []
				)
		)
		.sort()

const on = lint("imports", importRules, {
	"package.json": JSON.stringify({ ...JSON.parse(effectUiPackage), imports: packageImports }),
	"architecture.config.ts": config,
	...imports,
})
assert.deepEqual(on, expected("[on]", true), "imports in an Effect UI frontend")

// Without Effect UI, no module is a view module: the older rules read the same files as before.
const off = lint("imports-off", importRules, {
	"package.json": JSON.stringify({ imports: packageImports }),
	"architecture.config.ts": config,
	...imports,
})
assert.deepEqual(off, expected("[off]", false), "imports without Effect UI")
assert.deepEqual(
	lint("names-off", ["view-module-names"], { "package.json": "{}", "architecture.config.ts": config, ...names }),
	[],
	"view-module-names without Effect UI"
)

// A view module belongs to the frontend: outside frontend.app, a module of view functions is read like any other.
assert.deepEqual(
	lint("outside-frontend", ["view-module-names"], {
		"package.json": effectUiPackage,
		"architecture.config.ts": `export default { frontend: { app: "src/web" } }\n`,
		...names,
	}),
	[],
	"view-module-names outside the frontend"
)

fs.rmSync(projects, { recursive: true, force: true })
process.stdout.write(
	"view modules passed: exports of view and component modules carry the module's name, both are imported and re-exported by name, and the rules run only for an Effect UI frontend.\n"
)
