import { existsSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { relativeFile } from "../files.js"
import { globMatcher } from "../glob.js"
import { entryGlobs, sliceRoots, uiModuleAt } from "../project.js"
import { resolverFor } from "../resolve.js"

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** A slice-root module made only of re-exports is a second public entry, such as a lazily loaded `map-view.ts`. */
const isReexportOnly = (program) =>
	program.body.length > 0 &&
	program.body.every(
		(statement) =>
			statement.type === "ExportAllDeclaration" ||
			(statement.type === "ExportNamedDeclaration" && statement.source != null)
	)

/**
 * A machine folder holds `model.ts`, `message.ts` and `update.ts`. Its `index.ts` is the machine's namespace, so code
 * reads `AddLine.Model` and `AddLine.update` from one import.
 */
const isMachineIndex = (filename) =>
	/(^|\/)index\.tsx?$/.test(filename) &&
	["model.ts", "message.ts", "update.ts"].every((file) => existsSync(resolve(dirname(filename), file)))

const rule = {
	meta: {
		type: "problem",
		docs: {
			description:
				"Re-exports belong only in a slice's or a package's public entry file, or in the index.ts of a machine folder, one that holds model.ts, message.ts and update.ts. An entry lists what it re-exports or re-exports a module as a namespace, and re-exports a component or view module of an Effect UI frontend with a bare `export *` or by name. The entries and slice roots default to `architecture.config.ts`.",
		},
		schema: [
			{
				type: "object",
				properties: {
					entries: { type: "array", items: { type: "string" } },
					sliceRoots: { type: "array", items: { type: "string" } },
				},
				additionalProperties: false,
			},
		],
	},
	create(context) {
		const options = context.options[0] ?? {}
		const filename = relativeFile(context)
		// Under a slice root, each PascalCase folder is a slice. Its index.ts is its entry.
		const slices = (options.sliceRoots ?? sliceRoots()).map((folder) => ({
			entry: new RegExp(`^${escape(folder)}/[A-Z][^/]*/(?:[A-Z][^/]*/)*index\\.ts$`),
			module: new RegExp(`^${escape(folder)}/[A-Z][^/]*/(?:[A-Z][^/]*/)*[^/]+\\.ts$`),
		}))
		const isPublicEntry =
			globMatcher(options.entries ?? entryGlobs())(filename) ||
			slices.some((slice) => slice.entry.test(filename)) ||
			(slices.some((slice) => slice.module.test(filename)) && isReexportOnly(context.sourceCode.ast)) ||
			isMachineIndex(context.filename)
		const resolve = resolverFor(context.cwd)
		/**
		 * A component or view module of an Effect UI frontend, whose exports already carry its name, so `export *` lists them
		 * well.
		 */
		function isViewModule(source) {
			const target = typeof source === "string" ? resolve(source, context.filename) : undefined
			return target?.isProjectModule === true && uiModuleAt(target.file) !== undefined
		}
		function report(node) {
			if (!isPublicEntry) context.report({ node, message: "Re-export only from a slice's public entry file." })
		}
		return {
			ExportAllDeclaration(node) {
				if (!isPublicEntry) return report(node)
				// `export * as Orders from …` names one module namespace; a bare `export *` names nothing. The exports of a
				// component or view module each carry the module's name, so a bare `export *` of one still says where each
				// name comes from.
				if (node.exported === null && !isViewModule(node.source.value))
					context.report({
						node,
						message:
							"List public symbols explicitly, or export one module as a namespace (export * as Name); do not use a bare export * in a slice entry. Only a component or view module of an Effect UI frontend may be re-exported with a bare export *.",
					})
			},
			ExportNamedDeclaration(node) {
				if (node.source !== null) report(node)
			},
		}
	},
}

export default rule
