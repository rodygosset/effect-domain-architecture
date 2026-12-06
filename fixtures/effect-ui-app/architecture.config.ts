export default {
	sourceRoots: ["src"],
	// Card.ts is a view module, so check-program reads it by name even though it is listed here as a namespace.
	frontend: { app: "src", features: ["cart", "ordering"], namespaceModules: ["src/components/Card.ts"] },
	runtimeModules: ["node:*"],
}
