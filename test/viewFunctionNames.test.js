import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const packageRoot = path.resolve(import.meta.dirname, "..")
const oxlint = path.join(packageRoot, "node_modules/oxlint/bin/oxlint")
const projects = fs.mkdtempSync(path.join(os.tmpdir(), "effect-domain-view-names-"))

/**
 * Writes a project with `files` and a `.oxlintrc.json` that turns on only `view-function-names`, lints it, and returns
 * each finding as `line: message`.
 */
function lint(name, files) {
	const root = path.join(projects, name)
	const config = {
		jsPlugins: [path.join(packageRoot, "lint/index.js")],
		categories: { correctness: "off" },
		rules: { "effect-domain/view-function-names": "error" },
	}
	for (const [file, content] of Object.entries({ ".oxlintrc.json": JSON.stringify(config), ...files })) {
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
		.map((diagnostic) => `${diagnostic.labels[0].span.line}: ${diagnostic.message}`)
		.sort((left, right) => Number.parseInt(left) - Number.parseInt(right))
}

const effectUiPackage = JSON.stringify({ dependencies: { "@effect/ui": "0.0.0" } })

/** Each line that declares a view function the rule rejects ends in `// fails`. */
const views = `import type { View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import type { H } from "@effect/ui/html/Html"
import * as OpenTui from "@effect/ui-opentui/OpenTui"
import type * as Ui from "@effect/ui"

type Builder<M> = Html.H<M>
type Message = { readonly _tag: "Clicked" }

export const view = <M>(h: Html.H<M>) => h.div // fails
export const moreView = <M>(h: Builder<M>) => h.button // fails
export function row<M>(h: H<M>, label: string) { return h.li(label) } // fails
export const cell = function <M>(h: View.Helper<M, unknown>) { return h.td } // fails
export const line = (h: OpenTui.H<Message>) => h.text // fails
export const Menu = {
	item: <M>(h: Html.H<M>) => h.li, // fails
	separator<M>(h: Html.H<M>) { return h.hr }, // fails
	size: 3,
}
export const badgeView = (h: Ui.View.Helper<unknown, unknown>) => h // fails
const chip = (h: Ui.View.WithTags<unknown>) => h // fails
export { chip }
export const tagView = (<M>(h: Html.H<M>) => h.span) satisfies object // fails
export const pill = (<M>(h: Html.H<M>) => h.span) as unknown // fails
export const notEntry = (h: Ui.Other.Helper) => h
// A view function the module keeps to itself is camelCase, which check-program checks.
const sideView = <M>(h: Html.H<M>) => h.aside
function footer<M>(h: Html.H<M>) { return h.footer }
const Local = { item: <M>(h: Html.H<M>) => h.li }
export function Page<M>(h: Html.H<M>) {
	const inner = (nested: Html.H<M>) => nested.p
	return h.main.children(inner(h), sideView(h), footer(h), Local.item(h))
}

export const View = <M>(h: Html.H<M>) => h.div
export const Card = <M>(h: Html.H<M>) => h.section
export function Field<M>(h: H<M>, label: string) { return h.label(label) }
export const Toolbar = { Item: <M>(h: Html.H<M>) => h.li }
const label = (text: string) => text
const notBuilder = <M>(h: Other.H<M>) => h
export const Lazy = Html.lazy((h: Html.H<Message>) => h.div)
export const Counter = Html.component({ name: "Counter" }).make({
	init: () => 0,
	update: (count: number) => count + 1,
	view: (h: Html.H<Message>, count: number) => h.p(String(count)),
})
export const Rows = <M>(h: Html.H<M>, labels: ReadonlyArray<string>) =>
	h.ul.children(labels.map((text) => ((inner: Html.H<M>) => inner.li(text))(h)))
`

const failingLines = views.split("\n").flatMap((text, index) => (text.endsWith("// fails") ? [index + 1] : []))

const findings = lint("effect-ui", { "package.json": effectUiPackage, "src/views.ts": views })
assert.deepEqual(
	findings.map((finding) => Number.parseInt(finding)),
	failingLines,
	`view-function-names reports the wrong lines:\n${findings.join("\n")}`
)
assert.match(findings[0], /view takes a view builder first/)
assert.match(findings[0], /Name view functions in CapitalCase, like components/)
assert.match(findings[0], /Name it for what it draws, such as Card\./)
assert.match(findings[1], /Name it More\./)
assert.match(findings[2], /Name it Row\./)
assert.match(findings[5], /Menu\.item takes a view builder first/)
assert.doesNotMatch(findings.join("\n"), /Name it View\b/)

// In a view module, a module that exports a view function and makes no component, an exported view function takes the
// module's name or starts with it. Lint leaves a private one to check-program.
const listRow = `import type { Html } from "@effect/ui/html"

export const view = <M>(h: Html.H<M>) => h.li
export const shellView = <M>(h: Html.H<M>) => h.div
export const listRowCell = <M>(h: Html.H<M>) => h.span
const badgeView = <M>(h: Html.H<M>) => h.span
`
assert.deepEqual(
	lint("view-module", { "package.json": effectUiPackage, "src/listRow.ts": listRow }).map((finding) =>
		finding.replace(/^(\d+): (\w+) .* (Name it \w+\.).*$/, "$1 $2 $3")
	),
	["3 view Name it ListRow.", "4 shellView Name it ListRowShell.", "5 listRowCell Name it ListRowCell."],
	"view-function-names in a view module"
)

// The frontend app's own package.json turns the rule on, as in a workspace whose root package.json lists no UI package.
const workspace = lint("workspace", {
	"package.json": JSON.stringify({ workspaces: ["apps/*"] }),
	"architecture.config.ts": `export default { frontend: { app: "apps/web/src" } }\n`,
	"apps/web/package.json": effectUiPackage,
	"apps/web/src/views.ts": views,
})
assert.equal(workspace.length, failingLines.length, `the frontend app's package.json:\n${workspace.join("\n")}`)

// Without Effect UI, the rule reports nothing.
assert.deepEqual(lint("other", { "package.json": "{}", "src/views.ts": views }), [], "a project without @effect/ui")

// frontend.framework decides over the dependencies.
assert.equal(
	lint("framework", {
		"package.json": "{}",
		"architecture.config.ts": `export default { frontend: { framework: "effect-ui" } }\n`,
		"src/views.ts": views,
	}).length,
	failingLines.length,
	`frontend.framework "effect-ui"`
)
assert.deepEqual(
	lint("framework-off", {
		"package.json": effectUiPackage,
		"architecture.config.ts": `export default { frontend: { framework: "other" } }\n`,
		"src/views.ts": views,
	}),
	[],
	`frontend.framework "other"`
)

fs.rmSync(projects, { recursive: true, force: true })
process.stdout.write(
	"view-function-names passed: lowercase exported view functions fail with a module-named suggestion in a view module, CapitalCase ones, private ones, component members and inline callbacks pass, and the rule runs only for an Effect UI frontend.\n"
)
