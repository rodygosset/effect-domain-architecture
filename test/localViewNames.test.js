import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { loadConfig } from "../config.js"
import { auditProgram } from "../program/audit.js"

const packageRoot = path.resolve(import.meta.dirname, "..")
const projects = fs.mkdtempSync(path.join(os.tmpdir(), "effect-domain-local-view-names-"))

const tsconfig = JSON.stringify({
	compilerOptions: { module: "ESNext", moduleResolution: "Bundler", strict: true, noEmit: true, skipLibCheck: true },
	include: ["src/**/*", "types/**/*"],
})
/** The types of Effect UI the check reads, as the effect-ui-app fixture declares them. */
const effectUiTypes = fs.readFileSync(path.join(packageRoot, "fixtures/effect-ui-app/types/effectUi.d.ts"), "utf8")

/** Writes a project with `files` and returns each `local-view-names` finding as `file:line name`, then the messages. */
async function check(name, files) {
	const root = path.join(projects, name)
	const all = {
		"tsconfig.json": tsconfig,
		"types/effectUi.d.ts": effectUiTypes,
		"architecture.config.ts": `export default { sourceRoots: ["src"] }\n`,
		...files,
	}
	for (const [file, content] of Object.entries(all)) {
		fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
		fs.writeFileSync(path.join(root, file), content)
	}
	const findings = auditProgram(root, await loadConfig(root)).filter((finding) => finding.rule === "local-view-names")
	return {
		lines: findings.map((finding) => `${finding.file}:${finding.line} ${finding.message.split(" ")[0]}`).sort(),
		messages: findings.map((finding) => finding.message),
	}
}

const effectUiPackage = JSON.stringify({ dependencies: { "@effect/ui": "0.0.0" } })

/** Each line that declares a name the rule rejects ends in `// fails`. */
const views = `import { Html } from "@effect/ui/html"
import type { View } from "@effect/ui"

type Message = { readonly _tag: "Clicked" }
type Lookalike = { readonly _tag: "Element" }

const NoteDef = Html.component({ name: "Note" })

function Header<M>(h: Html.H<M>) { return h.section } // fails
const rowView = <M>(h: Html.H<M>, label: string) => h.li(label) // fails
const RowView = <M>(h: Html.H<M>) => h.li // fails
const footer = <M>(h: Html.H<M>) => h.section
const maybeBadgeView = <M>(h: Html.H<M>, isShown: boolean) => (isShown ? h.span("New") : null) // fails
const listView = <M>(h: Html.H<M>, labels: ReadonlyArray<string>) => labels.map((label) => h.li(label)) // fails
const labelView = (label: string) => label.toUpperCase()
const lookalikeView = (): Lookalike => ({ _tag: "Element" })
const toolbarView = NoteDef.fragment((h, count: number) => h.div(String(count))) // fails
const toolbar = NoteDef.fragment((h, count: number) => h.div(String(count)))
const noteView = NoteDef.view((h) => h.div.children(toolbar(h, 1), toolbarView(h, 2)))
const NoteView = NoteDef.view((h) => h.div) // fails
const Legend = Html.component({ name: "Legend" }).make({ view: (h) => h.p })

export const Note = NoteDef.make({ view: noteView })
export const NoteRow = <M>(h: Html.H<M>) => h.li
export function NoteCard<M>(h: Html.H<M>) {
	const titleView = h.p("Title") // fails
	const Body = () => h.div // fails
	const body = () => h.div
	function Divider() { return h.span } // fails
	return h.section.children(titleView, Body(), body(), Divider())
}
const Shared = <M>(h: Html.H<M>) => h.div
export { Shared }
export const used = [Header, rowView, RowView, footer, maybeBadgeView, listView, labelView, lookalikeView, NoteView, Legend]
export const draw = (h: Html.H<Message>, drawView: (inner: Html.H<Message>) => View.Element<Message>) => drawView(h)
`
const failing = views
	.split("\n")
	.flatMap((text, index) => (text.endsWith("// fails") ? [`src/views.ts:${index + 1}`] : []))

const found = await check("effect-ui", { "package.json": effectUiPackage, "src/views.ts": views })
assert.deepEqual(
	found.lines.map((line) => line.split(" ")[0]),
	failing.sort(),
	`local-view-names reports the wrong lines:\n${found.lines.join("\n")}`
)
const message = (name) => found.messages.find((text) => text.startsWith(`${name} `))
assert.match(message("Header"), /^Header is a function that draws with h and that this module keeps to itself/)
assert.match(message("Header"), /PascalCase is for what a module exports/)
assert.match(message("Header"), /Name it header, or a name that says what it draws\./)
assert.match(message("rowView"), /a View suffix is for a component's own Def\.view, as noteEditorView/)
assert.match(message("rowView"), /Name it row, or/)
assert.match(message("RowView"), /Name it row, or/)
assert.match(message("toolbarView"), /^toolbarView is a fragment/)
assert.match(message("NoteView"), /^NoteView is a view .*Name it note, or/)
assert.match(message("titleView"), /^titleView is a value/)
assert.match(message("titleView"), /See docs\/NAMING\.md, View functions\./)

// The same types read from the installed package, as a project sees them.
const moduleBody = (name) => {
	const start = effectUiTypes.indexOf(`declare module "${name}" {`)
	const end = effectUiTypes.indexOf("\n}\n", start)
	return effectUiTypes.slice(effectUiTypes.indexOf("\n", start) + 1, end)
}
const installed = await check("installed", {
	"package.json": effectUiPackage,
	"types/effectUi.d.ts": "export {}\n",
	"node_modules/@effect/ui/package.json": JSON.stringify({
		name: "@effect/ui",
		exports: { ".": { types: "./index.d.ts" }, "./html": { types: "./html.d.ts" } },
	}),
	"node_modules/@effect/ui/index.d.ts": moduleBody("@effect/ui"),
	"node_modules/@effect/ui/html.d.ts": moduleBody("@effect/ui/html"),
	"src/views.ts": views,
})
assert.deepEqual(installed.lines, found.lines, "Effect UI's types read from node_modules")

// Without Effect UI, the check reports nothing.
const other = await check("other", { "package.json": "{}", "src/views.ts": views })
assert.deepEqual(other.lines, [], "a project without @effect/ui")

fs.rmSync(projects, { recursive: true, force: true })
process.stdout.write(
	"local-view-names passed: a function, fragment or value that draws with h and that its module keeps to itself fails when it is PascalCase or ends in View, a component's own Def.view may end in View, and exported names, components, parameters and what draws nothing pass.\n"
)
