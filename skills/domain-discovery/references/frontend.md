# Frontend

The frontend is an entry point into the domain, like an HTTP endpoint. It sends commands and queries and shows the results. It holds no business rules.

Read this file when `repo.frontend.kind` is not `none`.

## Contents

- Transports
- Rules for every frontend
- Effect UI
- TanStack Start with Effect Atom
- Other frontends
- Frontend steps

## Transports

`repo.frontend.transport` says how the frontend reaches the domain.

- Refactor mode: keep the transport the code uses today. Changing it is a behavior change and needs a resolved tension.
- Greenfield mode: ask the user. Suggest `http-api` by default, `rpc` when the protocol may be something other than HTTP, such as WebSockets or workers, and `local` when the data should live on the user's device.

| Transport  | The frontend calls                                                                             | The frontend imports         |
| ---------- | ---------------------------------------------------------------------------------------------- | ---------------------------- |
| `rpc`      | an `RpcClient` built from `contract/Rpc.ts`                                                    | `contract/`                  |
| `http-api` | an `HttpApiClient` built from `contract/HttpApi.ts`                                            | `contract/`                  |
| `local`    | the command and query services directly, running in the browser on the layer from `browser.ts` | `contract/` and `browser.ts` |
| `other`    | the existing mechanism, moved behind one client service per context                            | `contract/`                  |

In every case, the frontend code that triggers a command or reads a query depends on a single service per context. Only the layer behind that service changes with the transport. This keeps screens the same if the transport changes later.

## Rules for every frontend

- Frontend files import a context only through the files in the table above. `bunx effect-domain check-program` rejects any other import, so add no rule of your own.
- Group frontend files by context, using the context folder names from the model.
- Reuse contract schemas such as `Order.Id` and `Money.Money` in frontend state. Never redefine a domain type in the frontend.
- A rule checked in the browser for quick feedback must also run in the domain. Put the shared check in a `Schema.check` on a value object, so both sides use the same code. With transport `local`, the aggregate already runs in the browser, so delete the copy.
- Show a domain error by matching on its `_tag`. Never parse error messages.
- Screen state stays in the frontend: open dialogs, form drafts, loading flags. It never enters the domain model.

## Effect UI

Effect UI builds each component from Schemas and pure `init`, `update` and `view` functions. The runtime runs its side effects, which are Commands and Subscriptions, and loads its data through queries. Keep its terms apart from the domain terms:

| Effect UI                                         | Domain                                                   | Relationship                                                                           |
| ------------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Message `ClickedPlaceOrder`                       | none                                                     | a fact about the screen                                                                |
| `Command.Service` `PlaceOrder`                    | command `PlaceOrder`                                     | the Effect UI Command sends the domain command through the client service              |
| Message `SucceededPlaceOrder`, `FailedPlaceOrder` | the command's result, or error `OrderAlreadyPlacedError` | the screen learns the result                                                           |
| `Query.Service` `GetOrder`                        | query `GetOrder`                                         | the component lists it in `queries`, and the runtime keeps its result beside the Model |
| Model                                             | aggregate                                                | the Model holds what the user did, never a copy of fetched data or business state      |
| Subscription, or a `Query.StreamService`          | a stream, such as a streaming query                      | each new value arrives as a message, or replaces the query's result                    |

Target layout, following Effect UI's own guide to organizing an app. `effect-domain check-naming` and `check-program` check it once `frontend.app` names the app's root and `frontend.features` lists its features (`docs/NAMING.md`, Lay out an Effect UI app):

```
<frontend>/src/
  entry.client.ts             BrowserHost.mount(App, ...), with platform Layers such as the HTTP client only
  App.ts                      the root component, the one module that imports pages
  routes.ts                   the app's routes
  navigation.ts               Router.navigable over the routes
  domain/                     Schemas and Query tags the screens share, built from contract schemas
  queries/
    orderingQueries.ts        the context's Query.Service classes, calling the client service, read as OrderingQueries
  kit/                        unstyled headless components no context owns
  components/                 styled components and views that several contexts or pages use
  <context>/
    services/OrderingClient.ts       the context's client service and its layers
    components/CheckoutForm.ts       a component, exported as CheckoutForm, with the Command.Service it runs
    components/CheckoutForm.scene.test.ts
    orderTotals.ts                   a pure module, read through a namespace
  pages/                      one <Name>Page.ts per screen, in folders that mirror the URL
```

A component or view module is PascalCase, named for its main export, and imported by name: `import { CheckoutForm, CheckoutFormMessage } from "#ordering/components/CheckoutForm"`. A pure module stays camelCase and is read through a namespace.

A component provides the layers of its Commands and queries itself, with `Component.provide`. The entry module provides only platform layers, never a client service.

The client service in `OrderingClient.ts` depends on the transport:

| Transport  | Client service                                                                                                                            |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `rpc`      | `Context.Service` over `RpcClient.make(OrderingRpcs)`, with `RpcClient.layerProtocolHttp`                                                 |
| `http-api` | `Context.Service` over `HttpApiClient.make(api)`, with `FetchHttpClient.layer`                                                            |
| `local`    | none: Commands and queries yield the context's services, such as `Orders.Service`, and the component provides the layer from `browser.ts` |
| `other`    | `Context.Service` whose methods wrap the existing calls                                                                                   |

An Effect UI Command, here with transport `rpc`. Its body returns a message of the component that runs it, for the success and for each failure. With another transport, only the line that calls the client changes.

```ts
export class PlaceOrder extends Command.Service<PlaceOrder>()("ordering/PlaceOrder", {
	args: { id: Order.Id },
	success: CheckoutFormMessage,
	invalidates: () => [OrdersTag],
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const client = yield* OrderingClient
			return ({ id }) =>
				client.PlaceOrder(new PlaceOrderCommand({ id })).pipe(
					Effect.as(CheckoutFormMessage.SucceededPlaceOrder({ id })),
					Effect.catchTag("OrderAlreadyPlacedError", () =>
						Effect.succeed(CheckoutFormMessage.FailedPlaceOrder({ reason: "AlreadyPlaced" }))
					),
					Effect.catch(() => Effect.succeed(CheckoutFormMessage.FailedPlaceOrder({ reason: "Unavailable" })))
				)
		})
	)
}
```

Import the contract's `PlaceOrder` as `PlaceOrderCommand` so it does not clash with the Effect UI Command name. The Command lives in the file of the component that runs it. `invalidates` names the query tags a run makes stale, so the queries that show orders load again. Load query results through a `Query.Service` listed in the component's `queries`, never into the Model. A Subscription turns a stream into messages while it is listed. When the server pushes changes, such as a streaming `Rpc` or an HTTP event stream, define the query with `Query.StreamService` instead.

## TanStack Start with Effect Atom

Atoms from `effect/reactivity` call the domain, and `@effect/atom-react` hooks read the atoms.

Target layout:

```
src/
  <context>/                  the bounded contexts
  server/                     transport wiring for rpc or http-api
  routes/
    <screen>.tsx              components: useAtomValue, useAtomSet
  web/
    <context>/
      client.ts               the client for the transport
      atoms.ts                queries and mutations with reactivity keys
```

The client and the atoms depend on the transport:

| Transport  | `server/`                                                                        | `web/<context>/client.ts` and `atoms.ts`                                                   |
| ---------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `rpc`      | `HttpRouter.toWebHandler` over `RpcServer.layerHttp`, mounted on a server route  | `AtomRpc.Service` with the group; atoms from `.query` and `.mutation`                      |
| `http-api` | `HttpRouter.toWebHandler` over `HttpApiBuilder.layer`, mounted on a server route | `AtomHttpApi.Service` with the API; atoms from `.query` and `.mutation`                    |
| `local`    | none                                                                             | `Atom.runtime` on the layer from `browser.ts`; atoms and `fn` atoms that call the services |
| `other`    | the existing server code                                                         | `Atom.runtime` on a client service that wraps the existing calls                           |

Atoms with transport `rpc`:

```ts
export class OrderingClient extends AtomRpc.Service<OrderingClient>()("web/OrderingClient", {
	group: OrderingRpcs,
	protocol: RpcClient.layerProtocolHttp({ url: "/rpc" }).pipe(
		Layer.provide([FetchHttpClient.layer, RpcSerialization.layerNdjson])
	),
}) {}

export const draftOrders = OrderingClient.query("ListDraftOrders", new ListDraftOrders({}), {
	reactivityKeys: ["orders"],
})
export const placeOrder = OrderingClient.mutation("PlaceOrder")
```

- A component calls `useAtomSet(placeOrder)` with `{ payload, reactivityKeys: ["orders"] }`. The mutation refreshes every query on the same key. Name reactivity keys after aggregates. With transport `local`, give each mutation atom the same keys through `Atom.withReactivity`.
- Read query atoms with `useAtomValue`. It returns an `AsyncResult`. Match the failure on the error `_tag`.
- Mount server handlers with the server route API of the project's TanStack Start version.
- To render on the server with data, dehydrate the atoms in the loader with `Hydration.dehydrate`. Wrap the page in `HydrationBoundary` from `@effect/atom-react`. With transport `local`, there is no server data to render.

## Other frontends

Set `repo.frontend.kind` to `other`. The plan moves each call to the domain behind one client service per context and leaves the screen code as it is.

## Frontend steps

Add these steps after the contracts exist. Each step names the command and query ids whose callers it moves in `refs`.

In greenfield mode there is nothing to move. Build each screen on its client service from the start, using steps 1 and 5 only.

1. Add one client service per context for the transport. With transport `local`, add `browser.ts` and the browser repositories instead.
2. Move the screens of one context at a time onto its client service. For Effect UI, replace each direct call with a Command or a query. For TanStack Start, replace each loader call or `fetch` with a query or mutation atom.
3. Move each business rule found in frontend code into its aggregate or value object. Keep a browser copy only as a shared `Schema.check`, and only when the domain does not already run in the browser.
4. Replace polling with a `Query.StreamService` or a Subscription (Effect UI), or a stream atom (TanStack Start), when the model has an event the screen waits for.
5. Move frontend files into the `<context>/` folders and add the import lint rule.
6. Delete the old endpoints and client code that nothing calls.
