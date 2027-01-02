/**
 * The layout of an Effect UI app, as Effect UI's guide « Organizing an app » lays it out: a few root files, the folders
 * `domain/`, `queries/`, `kit/`, `components/`, `pages/`, `api/` and `test/`, and one folder per feature or context.
 * `frontend.app` in `architecture.config.ts` is the app's root, and `frontend.rootFiles`, `frontend.rootFolders` and
 * `frontend.features` list what it holds. `frontend.featuresFolder`, when set, names a root folder whose every folder is a
 * feature, as `features/catalog`. `frontend.featuresShareComponents` lets a feature import the components of another one.
 * `frontend.slices` takes the guide's later layout instead, « Project structure »: a slice per domain type at the root,
 * which holds only `services/`, `queries/`, `presentation/` and `components/`. It lists the slices, or is `true` to take any other root
 * folder as one. `frontend.pureFolders` lists the root folders that import only `domain/` and each other, as `texts/`.
 * docs/NAMING.md, Lay out an Effect UI app, states the rules.
 */
import ts from "../typescript.js"
import { wordsOf } from "./effectUi.js"
import { globMatcher } from "./glob.js"

/** What the root of an Effect UI app holds when `architecture.config.ts` doesn't say. */
export const appLayoutDefaults = {
	rootFiles: ["App.ts", "routes.ts", "navigation.ts", "entry.*.ts", "translations.ts", "styles.css"],
	rootFolders: ["domain", "queries", "kit", "components", "pages", "api", "test"],
	features: [],
}

/** What the root of an Effect UI app laid out in slices holds when `architecture.config.ts` doesn't say. */
export const sliceLayoutDefaults = {
	rootFiles: ["App.ts", "routes.ts", "navigation.ts", "entry.*.ts", "styles.css"],
	rootFolders: ["domain", "presentation", "components", "kit", "pages", "server", "test"],
}

/** The folders a slice holds, and nothing beside them. */
export const sliceFolders = ["services", "queries", "presentation", "components"]

/** Whether the config lays the app out in slices, listed or not. */
export const isSlicesLayout = (frontend) => frontend?.slices === true || Array.isArray(frontend?.slices)

/**
 * The layout of the Effect UI app `frontend.app` names, or `undefined` when the frontend is no Effect UI app or the
 * config sets no `frontend.app`. Paths are relative to the project root, with `/` between folders.
 *
 * @param {{ app?: string, rootFiles?: ReadonlyArray<string>, rootFolders?: ReadonlyArray<string>, features?: ReadonlyArray<string>, featuresFolder?: string, featuresShareComponents?: boolean, slices?: boolean | ReadonlyArray<string>, pureFolders?: ReadonlyArray<string> }} frontend
 * @param {boolean} isEffectUi
 */
export function appLayoutOf(frontend, isEffectUi) {
	if (!isEffectUi || frontend.app === undefined) return undefined
	const app = frontend.app.replace(/\/$/, "")
	const hasSlices = isSlicesLayout(frontend)
	/** The slices the config lists, or `undefined` when it takes any hyphenated folder as one. */
	const slices = Array.isArray(frontend.slices) ? new Set(frontend.slices) : undefined
	const defaults = hasSlices ? { ...appLayoutDefaults, ...sliceLayoutDefaults } : appLayoutDefaults
	const rootFiles = frontend.rootFiles ?? defaults.rootFiles
	const rootFolders = new Set(frontend.rootFolders ?? defaults.rootFolders)
	const features = new Set(frontend.features ?? appLayoutDefaults.features)
	const featuresFolder = frontend.featuresFolder
	const isRootFile = globMatcher(rootFiles)
	/** A file's path inside the app, as `pages/parts/PartPage.ts`, or `undefined` for a file outside it. */
	const inside = (file) => {
		const relative = file.replaceAll("\\", "/")
		if (app === "." || app === "") return relative.startsWith("..") ? undefined : relative
		return relative.startsWith(`${app}/`) ? relative.slice(app.length + 1) : undefined
	}
	return {
		app,
		rootFiles,
		rootFolders: [...rootFolders],
		features: [...features],
		featuresFolder,
		/** Whether a feature may import the components of another feature. */
		featuresShareComponents: frontend.featuresShareComponents === true,
		/** Whether the app is laid out in slices: every root folder that isn't one of `rootFolders` is a slice. */
		hasSlices,
		/** The names of the slices the config lists, or `undefined` when it lists none. */
		slices: slices === undefined ? undefined : [...slices],
		/** The root folders that hold no app code, as `domain/` does: they import `domain/` and each other only. */
		pureFolders: new Set(hasSlices ? (frontend.pureFolders ?? []) : []),
		inside,
		/**
		 * Whether a file of the app's root may sit there: a root file, or a test, as `App.scene.test.ts` or a Story test
		 * of a flow that crosses pages.
		 */
		isRootFileAllowed: (name) => isRootFile(name) || /\.test\.[cm]?[jt]sx?$/.test(name),
		/**
		 * Whether a folder of the app's root may sit there: one of `rootFolders`, of `features`, or `featuresFolder`. In
		 * an app laid out in slices, the config lists the slices, or any other folder is one. Either way a slice is named
		 * in lowercase words joined with hyphens.
		 */
		isRootFolderAllowed: (name) =>
			rootFolders.has(name) ||
			features.has(name) ||
			name === featuresFolder ||
			(hasSlices && hyphenated.test(name) && (slices === undefined || slices.has(name))),
		/**
		 * Where a file sits in the app: `area` is `"root"` for a file of the app's root, the root folder's name for one of
		 * `rootFolders`, `"feature"` for a file of a feature's folder, and `"other"` for any other folder. `feature` names
		 * the feature, `featureRoot` its folder inside the app, as `features/catalog`, and `path` the file's path inside
		 * the app. A feature's `segments` start at its folder, so `segments[1]` is `components` for one of its components.
		 * `undefined` for a file outside the app.
		 */
		areaOf(file) {
			const path = inside(file)
			if (path === undefined) return undefined
			const segments = path.split("/")
			if (segments.length === 1) return { area: "root", path, segments }
			const [top = ""] = segments
			if (rootFolders.has(top)) return { area: top, path, segments }
			if (hasSlices || features.has(top))
				return { area: "feature", feature: top, featureRoot: top, path, segments }
			const [, feature = ""] = segments
			if (top === featuresFolder && segments.length > 2)
				return { area: "feature", feature, featureRoot: `${top}/${feature}`, path, segments: segments.slice(1) }
			return { area: "other", path, segments }
		},
	}
}

/** A folder's name in lowercase words joined with hyphens, as `work-orders`. */
export const hyphenated = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/

/** Whether a call's expression is `Route.make`, also read through a namespace, as `Ui.Route.make`. */
const isRouteMake = (expression) =>
	ts.isPropertyAccessExpression(expression) &&
	expression.name.text === "make" &&
	((ts.isIdentifier(expression.expression) && expression.expression.text === "Route") ||
		(ts.isPropertyAccessExpression(expression.expression) && expression.expression.name.text === "Route"))

/**
 * The paths of the routes `text`, a routes module, declares with `Route.make("/parts/:id", …)`. Only string literals
 * count, so a path built at run time is not read.
 *
 * @param {string} file
 * @param {string} text
 * @returns {Array<string>}
 */
export function routePathsIn(file, text) {
	const source = ts.parse(file, text)
	const paths = []
	function visit(node) {
		if (ts.isCallExpression(node) && isRouteMake(node.expression)) {
			const [first] = node.arguments
			if (first !== undefined && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first)))
				paths.push(first.text)
		}
		ts.forEachChild(node, visit)
	}
	visit(source)
	return paths
}

/** A route's static segments, as `["work-orders", "new"]` for `/work-orders/:id/new`. */
const staticSegmentsOf = (route) =>
	route.split("/").filter((segment) => segment !== "" && !segment.startsWith(":") && !segment.includes("*"))

/**
 * The folder under `pages/` that a route's path names: its static segments in camelCase, as `workOrders/new` for
 * `/work-orders/new` and `parts` for `/parts/:id`. A param segment and the catch-all `*` get no folder, so `/` and `/*`
 * name `pages/` itself. In an app laid out in slices, the segments stay as the URL writes them, as `work-orders/new`.
 *
 * @param {string} route
 * @param {boolean} [hasSlices]
 */
export const pageFolderOf = (route, hasSlices = false) =>
	hasSlices
		? staticSegmentsOf(route).join("/")
		: staticSegmentsOf(route)
				.map((segment) =>
					wordsOf(segment)
						.map((word, index) => (index === 0 ? word : `${word[0]?.toUpperCase()}${word.slice(1)}`))
						.join("")
				)
				.join("/")
