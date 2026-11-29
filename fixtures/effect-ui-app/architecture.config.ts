export default {
	sourceRoots: ["src"],
	// card.ts is a view module, so check-program reads it by name even though it is listed here as a namespace.
	frontend: { app: "src", namespaceModules: ["src/view/card.ts"] },
	runtimeModules: ["node:*"],
}
