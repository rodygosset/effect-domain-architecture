import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const checker = path.resolve(import.meta.dirname, "../skills/domain-discovery/scripts/check-model.mjs")
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "effect-domain-check-model-"))

const confirmed = { status: "confirmed", evidence: ["user: the owner said so"] }

/** The smallest model the checker accepts: one context with one aggregate, its id, command and error. */
const model = {
	version: 1,
	repo: {
		mode: "greenfield",
		checks: ["bun run check"],
		layout: { contextRoot: "src/<context>" },
		storage: "none",
		frontend: { kind: "none" },
	},
	purpose: { summary: "Take orders.", users: ["customer"], value: "Orders arrive.", ...confirmed },
	glossary: [
		{ id: "term.order", term: "Order", meaning: "A request.", context: "ctx.ordering", retire: [], ...confirmed },
	],
	subdomains: [{ id: "sub.ordering", name: "Ordering", kind: "core", why: "It is the business.", ...confirmed }],
	contexts: [
		{
			id: "ctx.ordering",
			name: "Ordering",
			subdomain: "sub.ordering",
			purpose: "Orders.",
			module: "src/ordering",
			...confirmed,
		},
	],
	relations: [],
	valueObjects: [
		{
			id: "vo.orderId",
			context: "ctx.ordering",
			name: "Id",
			kind: "id",
			shape: "integer",
			rules: [],
			replaces: [],
			...confirmed,
		},
	],
	aggregates: [
		{
			id: "agg.order",
			context: "ctx.ordering",
			name: "Order",
			identity: "vo.orderId",
			why: "It guards its lines.",
			states: ["Open"],
			entities: [],
			invariants: [{ id: "inv.orderOnce", rule: "An order is placed once.", error: "err.alreadyPlaced" }],
			persistence: "none",
			...confirmed,
		},
	],
	commands: [
		{
			id: "cmd.place",
			aggregate: "agg.order",
			name: "place",
			intent: "Place an order.",
			actor: "customer",
			input: {},
			emits: [],
			rejectsWith: ["err.alreadyPlaced"],
			replaces: [],
			...confirmed,
		},
	],
	events: [],
	policies: [],
	queries: [],
	errors: [
		{
			id: "err.alreadyPlaced",
			context: "ctx.ordering",
			name: "AlreadyPlacedError",
			fields: {},
			meaning: "Placed twice.",
			...confirmed,
		},
	],
	externalSystems: [],
	tensions: [],
	stories: [
		{
			id: "sto.place",
			title: "Place",
			kind: "main",
			steps: ["Place an order."],
			refs: ["cmd.place"],
			...confirmed,
		},
		{
			id: "sto.twice",
			title: "Twice",
			kind: "case",
			steps: ["Place it again."],
			refs: ["err.alreadyPlaced"],
			...confirmed,
		},
	],
	outOfScope: [],
	openQuestions: [],
}

/** One plan step that creates `files` and refs every element, then the final step that updates the model. */
const withPlan = (files, extraRefs = []) => ({
	...model,
	plan: {
		steps: [
			{
				id: "step.order",
				title: "Build the order",
				refs: ["vo.orderId", "agg.order", "cmd.place", "err.alreadyPlaced", ...extraRefs],
				create: files.map((file) => ({ path: file, construct: "module" })),
				verify: ["bun run check"],
			},
			{
				id: "step.model",
				title: "Update the model",
				dependsOn: ["step.order"],
				edit: [{ path: "domain-model.json", change: "Match the code." }],
				verify: ["bun run check"],
			},
		],
	},
})

function check(plannedModel) {
	const file = path.join(folder, "domain-model.json")
	fs.writeFileSync(file, JSON.stringify(plannedModel))
	const result = spawnSync("node", [checker, file], { encoding: "utf8" })
	return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

try {
	const clean = check(withPlan(["src/ordering/domain/Order.ts"]))
	assert.equal(clean.status, 0, `A plan with one file per concept passes\n${clean.output}`)

	const narrowError = check(withPlan(["src/ordering/domain/Order.ts", "src/ordering/domain/AlreadyPlacedError.ts"]))
	assert.equal(narrowError.status, 1, "A plan that gives an error its own file fails")
	assert.ok(
		narrowError.output.includes(
			"src/ordering/domain/AlreadyPlacedError.ts would hold only the error AlreadyPlacedError"
		),
		narrowError.output
	)

	const narrowId = check(withPlan(["src/ordering/domain/Order.ts", "src/ordering/domain/Id.ts"]))
	assert.equal(narrowId.status, 1, "A plan that gives an id its own file fails")
	assert.ok(narrowId.output.includes("would hold only the id Id"), narrowId.output)
	assert.ok(narrowId.output.includes("(narrow-module)"), narrowId.output)

	const unsuffixed = withPlan(["src/ordering/domain/Order.ts"])
	const bare = check({ ...unsuffixed, errors: [{ ...unsuffixed.errors[0], name: "AlreadyPlaced" }] })
	assert.equal(bare.status, 1, "An error whose name doesn't end with Error fails")
	assert.ok(bare.output.includes('name "AlreadyPlaced" must end with "Error"'), bare.output)

	const shipping = { ...model.contexts[0], id: "ctx.shipping", name: "Shipping", module: "src/shipping" }
	const changeLog = {
		id: "vo.changeLog",
		context: "kernel",
		name: "ChangeLog",
		kind: "value",
		fields: { entries: "Array<String>" },
		rules: [],
		replaces: [],
		...confirmed,
	}
	const withKernel = (kernelContexts) => {
		const planned = withPlan(["src/ordering/domain/Order.ts"])
		const [step, last] = planned.plan.steps
		return {
			...planned,
			contexts: [...planned.contexts, shipping],
			valueObjects: [...planned.valueObjects, changeLog],
			sharedKernel: { module: "src/kernel", purpose: "Shared.", contexts: kernelContexts, ...confirmed },
			plan: { steps: [{ ...step, refs: [...step.refs, "vo.changeLog"] }, last] },
		}
	}
	const shared = check(withKernel(["ctx.ordering", "ctx.shipping"]))
	assert.equal(shared.status, 0, `A kernel two contexts use passes\n${shared.output}`)
	const lonely = check(withKernel(["ctx.ordering"]))
	assert.equal(lonely.status, 1, "A kernel only one context uses fails")
	assert.ok(lonely.output.includes("two contexts or more"), lonely.output)
	const { sharedKernel: _dropped, ...noKernel } = withKernel(["ctx.ordering", "ctx.shipping"])
	const orphan = check(noKernel)
	assert.equal(orphan.status, 1, "A kernel value object without a sharedKernel fails")
	assert.ok(orphan.output.includes('the model has no "sharedKernel"'), orphan.output)
	const placed = { id: "evt.placed", aggregate: "agg.order", name: "Placed", fields: {}, ...confirmed }
	const emitting = {
		...model,
		commands: model.commands.map((command) => ({ ...command, emits: ["evt.placed"] })),
		events: [placed],
	}

	const unreadEvent = check({ ...withPlan(["src/ordering/domain/Order.ts"], ["evt.placed"]), ...emitting })
	assert.equal(unreadEvent.status, 1, "An event that nothing reads fails")
	assert.ok(unreadEvent.output.includes("no policy or relation reads this event"), unreadEvent.output)

	const reaction = {
		id: "pol.confirm",
		context: "ctx.ordering",
		name: "ConfirmPlaced",
		trigger: { event: "evt.placed" },
		then: "cmd.place",
		timing: "eventual",
		replaces: [],
		...confirmed,
	}
	const readEvent = check({
		...withPlan(["src/ordering/domain/Order.ts"], ["evt.placed", "pol.confirm"]),
		...emitting,
		policies: [reaction],
	})
	assert.equal(readEvent.status, 0, `An event a policy reads passes\n${readEvent.output}`)

	const afterCommand = check({
		...withPlan(["src/ordering/domain/Order.ts"], ["pol.confirm"]),
		policies: [{ ...reaction, trigger: { after: "cmd.place" } }],
	})
	assert.equal(afterCommand.status, 0, `A policy that runs after a command passes\n${afterCommand.output}`)

	const planned = withPlan(["src/ordering/domain/Order.ts"])
	const withRules = (invariants) => ({
		...planned,
		aggregates: [{ ...planned.aggregates[0], invariants: [...planned.aggregates[0].invariants, ...invariants] }],
	})
	const computed = check(withRules([{ id: "inv.totalAddsUp", rule: "The total is the sum of the lines." }]))
	assert.equal(computed.status, 0, `A rule the aggregate computes passes without an error\n${computed.output}`)

	const unknownError = check(
		withRules([{ id: "inv.paidOnce", rule: "An order is paid once.", error: "err.paidTwice" }])
	)
	assert.equal(unknownError.status, 1, "A rule whose error the model doesn't have fails")
	assert.match(unknownError.output, /"error" points to unknown id "err\.paidTwice"/)

	/** The one-file plan of a refactor, with `extra` steps between building the order and updating the model. */
	const withSteps = (extra) => {
		const [step, last] = withPlan(["src/ordering/domain/Order.ts"]).plan.steps
		return {
			...withPlan([]),
			repo: { ...model.repo, mode: "refactor" },
			plan: { steps: [step, ...extra, last] },
		}
	}
	const editThenMove = withSteps([
		{
			id: "step.edit",
			title: "Edit the old file",
			edit: [{ path: "src/legacy/orders.ts", change: "Call Order.place." }],
			verify: ["bun run check"],
		},
		{
			id: "step.move",
			title: "Move the old file",
			move: [{ from: "src/legacy/orders.ts", to: "src/ordering/orders.ts" }],
			verify: ["bun run check"],
		},
	])
	const writeFile = (relative) => {
		fs.mkdirSync(path.dirname(path.join(folder, relative)), { recursive: true })
		fs.writeFileSync(path.join(folder, relative), "")
	}
	writeFile("src/legacy/orders.ts")
	const before = check(editThenMove)
	assert.equal(before.status, 0, `A plan that edits then moves a file on disk passes\n${before.output}`)
	fs.rmSync(path.join(folder, "src/legacy"), { recursive: true })
	writeFile("src/ordering/orders.ts")
	const after = check(editThenMove)
	assert.equal(after.status, 0, `The same plan passes once applied, with the file at its new path\n${after.output}`)

	const ghost = check(
		withSteps([
			{
				id: "step.move",
				title: "Move a file that isn't there",
				move: [{ from: "src/legacy/ghost.ts", to: "src/ordering/ghost.ts" }],
				verify: ["bun run check"],
			},
		])
	)
	assert.equal(ghost.status, 1, "A move from a file that never existed fails")
	assert.ok(ghost.output.includes("move source not found: src/legacy/ghost.ts"), ghost.output)

	const editAfterMove = check(
		withSteps([
			{
				id: "step.move",
				title: "Move the old file",
				move: [{ from: "src/legacy/orders.ts", to: "src/ordering/orders.ts" }],
				verify: ["bun run check"],
			},
			{
				id: "step.edit",
				title: "Edit the old path",
				edit: [{ path: "src/legacy/orders.ts", change: "Call Order.place." }],
				verify: ["bun run check"],
			},
		])
	)
	assert.equal(editAfterMove.status, 1, "An edit of a path an earlier step moved away fails")
	assert.ok(editAfterMove.output.includes("edited file not found: src/legacy/orders.ts"), editAfterMove.output)
} finally {
	fs.rmSync(folder, { recursive: true, force: true })
}
process.stdout.write(
	"check-model passed: one file per concept, no file for an id or an error alone, error names end with Error, a shared kernel serves two contexts or more, an event needs a reader, a rule names an error of the model or none, when the aggregate computes it, and the plan's moves and edits name files that exist at their step, before and after the plan is applied.\n"
)
