# Naming

Name a symbol for what it returns or does, with the verbs Effect uses: `make`, `from`, `to`, `decode`, `encode`, `is`, `maybe`. Don't invent new ones. Take domain nouns from the glossary in `domain-model.json`, which the domain-discovery skill writes.

Name an Option local, argument, prop, or getter `maybeName`. Schema fields keep their wire spelling. [SCHEMA.md](SCHEMA.md#absence) has the other Option rules.

## Services

A module holds one service. It exports `Shape`, the service's interface, a `Service` class keyed by its module path, and its layers. Consumers import the module as a namespace, so the module name says which service it is.

```ts
// packages/ordering/src/application/Orders.ts
export interface Shape {
	readonly getById: (id: Order.Id) => Effect.Effect<Order.Order, Order.NotFoundError | UnavailableError>
}

export class Service extends Context.Service<Service, Shape>()("@acme/ordering/application/Orders/Service", {
	make,
}) {}

export const layerNoDeps = Layer.effect(Service, Service.make)
export const layer = layerNoDeps.pipe(Layer.provide(PostgresOrderStore.layer))
export const layerDemo = layerNoDeps.pipe(Layer.provide(DemoOrderStore.layer(demoOrders)))
```

```ts
import * as Orders from "./Orders"

const program = Effect.gen(function* () {
	const orders = yield* Orders.Service
	return yield* orders.getById(id)
}).pipe(Effect.provide(Orders.layer))
```

- The key is the module's package path, then the class name. Oxlint's `deterministic-keys` checks it, and `service-module-shape` checks one `Context.Service` class per module, named `Service` (or `Client`), with `Shape` exported.
- A private service in a test file may take a role name such as `ApiClient`, derive its shape from `HttpApiClient.ForApi`, and keep its layer as a static.
- A wire client is `Client`: `PaymentsApi.Client`.
- Lint rejects `import { Service } from "./Orders"` and `import { Service as Orders } from "./Orders"` (`prefer-namespace-imports`).
- A context entry exports the module with `export * as Orders from "./application/Orders"`, never a bare `export *`.
- The service's own types live in its module. Its error type names domain errors and the app's one shared `UnavailableError`, never a store. The domain-discovery skill's `effect-mapping.md` has the table of which store failure becomes which error.
- Reach a service with `yield*` inside the function that needs it, never through a parameter typed as its `Shape`. The function's type then names the requirement, and its caller provides the service once. To run the same code on another implementation, such as a second database, provide that implementation to it (`Effect.provideService(count, SqlClient.SqlClient, python)`), rather than taking the client as an argument. A store a layer needs is yielded when the layer is built. A helper that only builds a piece of SQL takes no client: it builds the fragment with `Statement.fragment`, `Statement.literal` and `Statement.parameter`. check-program rejects a parameter typed as a service's interface (`service-parameter`):
    - the app's own services, and a shared interface a service's `Shape` names through an alias, such as `type Shape = AdminList.Store<…>`;
    - a library's services, such as `SqlClient.SqlClient`;
    - an interface with methods that a service extends, such as the `Statement.Constructor` that `SqlClient` extends.
- Request context, such as the signed-in person, is a service too. Its value is domain data: `CurrentActor.Service` holds an `Access.Actor`, the middleware provides it, and each command yields it. Domain functions stay pure and take that data as an argument: `Access.checkPermission(actor, "Orders")`.

## Layers

Anything that is or returns a `Layer` starts with `layer`. A module's default layer is `layer`. Every other layer adds a camelCase suffix that says how it differs:

| The suffix names                         | Example                             |
| ---------------------------------------- | ----------------------------------- |
| The technology behind the implementation | `layerPostgres`, `layerMemory`      |
| The part of the context it holds         | `layerStores`, `layerHandlers`      |
| A side effect it performs                | `layerInitialAccounts`              |
| What it provides                         | `layerSessionCookie`, `layerClient` |
| What it leaves out                       | `layerNoDeps`, for tests to provide |

A suffix that says none of these, such as `layerWithSessions`, leaves the reader to guess. An adapter module exports its own `layer`, read as `PostgresOrderStore.layer`. A module of layers is named for what it puts together, and so is its namespace: callers read `Orders.layer`, not `OrdersLayer.layer`. Never `Live`, `LiveLayer`, `DemoLayer`, or `postgresLayer`. Lint (`no-banned-names`) rejects a binding or namespace named `Live` or ending in `Layer`, and check-naming rejects a context module named `*Layer.ts`.

## Groups and clients

| Thing                          | Name                                                   | Example              |
| ------------------------------ | ------------------------------------------------------ | -------------------- |
| Domain row                     | Singular noun                                          | `Order`, `Invoice`   |
| HttpApi group                  | The domain name, plural if it would clash with the row | `Orders`             |
| Group class                    | `{GroupId}Group`                                       | `OrdersGroup`        |
| Service wrapping a wire client | `Client` in its module                                 | `PaymentsApi.Client` |

A group's ID (`"Orders"`) is on the wire, so it keeps its name when the service behind it changes. URL paths stay lowercase (`/orders`).

Don't alias the entity (`OrderEntity`) or suffix a service with `Repository`.

## Domain concept modules

A file in `domain/` holds one concept and the operations on it, the way an Effect module holds `Option` and `Option.map`. Callers read it through a namespace named for the file, and context entries export it as one: `export * as OrderLine from "../domain/OrderLine"`.

```ts
import { OrderLine, Product } from "@acme/ordering/contract"

const line = OrderLine.make(Product.getBySku("TEA-01"), { quantity: 2 })
const lines = OrderLine.save(order.lines, line)
const linesSchema = Schema.Array(OrderLine.OrderLine)
```

- The concept's schema and type take the module's name: `OrderLine.OrderLine`. Every other export drops the module's words: `OrderLine.make`, not `makeOrderLine`, and `Money.FromString`, not `MoneyFromString`. check-program rejects a name that repeats its module (`module-prefix`).
- Codecs, constructors, and matchers are module-level exports: `Order.Json`, `Invoice.fromOrder`, `OrderStatus.match`. A class's `make` needs the class as `this`, so the module binds it: `export const make = Order.make.bind(Order)`. `export const make = Order.make` throws when called, and lint's `unbound-method` refuses it. Write no other forwarding wrapper.
- Compose schemas through the schema: `Order.Order.mapFields(…)`, `Order.Status.literals`.
- A value derived from one instance stays a getter: `order.maybeShippedAt`.
- Operations on a list of a concept go in the concept's module, named for what happened to the list: `OrderLine.save(lines, line)`, `OrderLine.remove`. `with` and `delete` can't be export names.
- Give a type its own module only when it has operations of its own (`Money.add`), or more than one concept builds on it (`Address`, for `Customer` and `Shipment`). Otherwise it is a member of its concept: `Order.Id`, `Order.Status`. Reading another concept's member, as `Order` reads `Customer.Id`, doesn't make that member a shared type.
- Build a member with its own `make`: `Order.Id.make(…)`. Only the class the module is named for gets a module-level `make`.
- An error lives in the module of the concept whose rule raises it: `Order.NotFoundError`, `Order.AlreadyPlacedError`. [SCHEMA.md](SCHEMA.md#errors) names it and its tag.
- Errors that belong to no one concept but to a capability, such as a missing sign-in or permission, form one module named for that capability: `Access.NotSignedInError`, `Access.PermissionDeniedError`.
- A module earns its namespace with members or operations. check-program rejects a domain module that exports one schema, class or error and nothing else (`narrow-module`). Fold that export into the concept it belongs to.
- A domain concept stays in its context's `domain/`, even when it is only math. A concept that several contexts use with the same meaning goes in the shared kernel instead, as [CONTEXTS.md](CONTEXTS.md#share-a-kernel) says. A shared library holds only helpers that name no domain concept and that more than one package uses.
- Import a domain module as a namespace, never by name. A context entry holds only `export * as` lines. check-program rejects both (`concept-namespace`).

## Conversions

| You are                       | Name                                            |
| ----------------------------- | ----------------------------------------------- |
| Building a known-valid value  | `make`, `X.make`                                |
| Building from a sibling type  | `fromX`, `X.from`                               |
| Projecting to another type    | `toX`                                           |
| Parsing unknown or wire input | `decodeX` (an Effect) or `maybeX` (an `Option`) |
| Encoding with a codec         | `encodeX`                                       |

`maybe` fails quietly. A parse that can fail with `SchemaError` is `decode`.

Put the verb first: `toCsv(rows)`, `Money.fromCents(cents)`, not `rowsToCsv` or `moneyFromCents`. Lint's `conversion-names` rejects `To` or `From` mid-name unless the name starts with a verb, as `scrollToSection` does. Never name a constructor `fooOf(x)`. Schema and type share one name, never `FooSchema` or `FooType`.

A Schema class's identifier is its name, so errors show the name the code uses: `Schema.Class<OrderLine>("OrderLine")`. An `HttpApi` declares its class name (`HttpApi.make("OrderingApi")`), and a group class is its ID plus `Group`. Lint's `schema-class-identifiers` rejects any other identifier.

Lint rejects a module-level function that starts with a synonym of a listed verb (`no-unlisted-verbs`):

| Don't start with                  | Write                                                                                        |
| --------------------------------- | -------------------------------------------------------------------------------------------- |
| `create`, `build`                 | `make`: `Invoice.make`                                                                       |
| `compute`, `calculate`, `resolve` | `to`, or the noun for a number: `toTotal`, `lineCount`                                       |
| `equal`                           | `isSame…`, or `isSame = Schema.toEquivalence(X)`                                             |
| `ensure`, `upsert`, `reconcile`   | `sync` when it makes an outside object match the state. `with…` for a copy with one part set |

Union cases follow the same verbs: `SavedLine`, not `UpsertedLine` (`message-verbs`). Name a case for what happened to what, not for the field that changed. A function inside a service's `make` may keep the name of the API it wraps.

## Predicates and lookups

| You are                         | Name                  | Example                  |
| ------------------------------- | --------------------- | ------------------------ |
| Testing a boolean or type guard | `is*`                 | `isPaid`, `Order.isId`   |
| Reading an optional field       | `maybe*`              | `maybeDiscount`          |
| Listing related keys            | Plural noun           | `lineIds`                |
| Computing a number              | The noun, or `clamp*` | `pageCount`, `clampPage` |
| Looking up a catalog entry      | `get*`                | `Product.getBySku`       |

Use `has*` only for "this collection contains".

A predicate about what someone may do is named for the glossary command it allows, so a search for the command finds every check on it. For a `MarkPaid` command, write `Invoice.canMarkPaid`, not `isPaymentTracked`. A predicate about a state that waits for a command names that command too. When the command is `Dispatch`, write `isAwaitingDispatch`, not `isAwaitingShipping`.

A function that returns a boolean starts with a word from `predicatePrefixes` in `architecture.config.ts`, by default `is`, `has`, `can` or `should` (`predicate-names`). A function that changes something and reports how it went returns a named status, so the caller reads what happened: `Sync.run(…) === "Inactive"`, not `!Sync.run(…)`.

A boolean field, prop, or parameter states a fact: `isTotalShown`, `hasDiscount`. Never an instruction (`showTotal`, `withDiscount`) or a bare noun (`discount`). Lint's `boolean-names` rejects a boolean starting with `show`, `hide`, `include`, `exclude`, `orderBy`, `with`, `focusOn`, `enable`, `disable`, or `allow`. Review catches a bare noun.

String union members are PascalCase, like tags: `"NotReady"`, `"Shipped"`. Strings another system defines keep its spelling, such as a DOM attribute or a value stored in a database. Lint (`camel-case-literal-unions`) rejects only kebab-case, so review catches the rest.

## Abbreviations

Spell names out, in every word: `definition`, not `def`; `message`, not `msg`. Name a callback parameter for what it holds: `(line) =>`, `(event) =>`, `(left, right) =>` in a sort. Lint's `id-length`, `denied-names`, and `spelled-out-words` reject short words alone or inside a name. `naming.spelledOut` in `architecture.config.ts` adds a project's own, such as `lat` for latitude. Wire spellings pass: object keys, reads such as `bounds.lat`, and snake_case names.

`h` stays for a view builder, the name Effect UI gives it, and `x`, `y`, `z` for coordinates.

An object parameter is `options` for an optional settings object with a default, and `args` everywhere else. A parameter named for its data keeps its name: `order`, `page` (`object-param-names`). A UI framework's components take `props`, which the `propsFunctions` option allows.

## Constants

`const` already marks a constant, so bindings are camelCase: `pageSize`. PascalCase is for Schemas, classes, services, components, and the [view functions](#view-functions) a module exports.

Bind a duration as a `Duration` named for its use: `Duration.millis(300)`. A raw number may keep its unit: `retryDelayMs`. Declare a constant beside the code that uses it. A limit leads with `min` or `max`: `Order.maxLines`, not `orderMaxLines`. Names the environment or a spec owns stay: `process.env.PORT`, `"GET"`.

```ts
// Bad
export const DEFAULT_PAGE_SIZE = 50

// Good
export const defaultPageSize = 50
```

## View functions

In an Effect UI frontend, a view function takes a view builder first, `h: Html.H<M>`, and returns what it draws. Effect UI's guide says: "Name view functions in CapitalCase, like components (for example, `Card` and `Field`)." A call to an exported one then reads like a child component.

```ts
export const Card = <M>(h: Html.H<M>) => h.section.class("card")

Card(h).children(h.h2("Order total"))
```

A function is a view function when its first parameter is typed as an Effect UI view builder. That is `Html.H<M>`, `OpenTui.H<M>`, `Native.H<M>`, `H<M>` imported from Effect UI, `View.Helper`, `View.WithTags`, or a type alias in the same module that names one of these. A module may read them through a namespace of a package entry, as `Ui.View.Helper` after `import * as Ui from "@effect/ui"`.

### Name what a module keeps to itself in camelCase

A function, a fragment or a value that draws with `h` and that its module doesn't export is camelCase, named for what it draws, with no `View` suffix. Effect UI names its own this way: `NoteEditor.ts` keeps the fragment `discardDialog` to itself and calls it as `discardDialog(h, open)`. A helper inside a component's `view`, a fragment made with `Def.fragment` and a view function the module doesn't export all follow it. PascalCase then marks what other modules import, and `View` marks one thing only: a component's own view, made with `Def.view`, as Effect UI's `noteEditorView`.

```ts
// Don't write
const totalView = OrderDef.fragment((h, amount: Money) => h.p(Money.format(amount)))
const orderView = OrderDef.view((h, model) => {
	const RowView = (line: OrderLine) => h.li(line.label)
	return h.div.children(h.ul.children(model.lines.map(RowView)), totalView(h, model.total))
})

// Write
const total = OrderDef.fragment((h, amount: Money) => h.p(Money.format(amount)))
const orderView = OrderDef.view((h, model) => {
	const row = (line: OrderLine) => h.li(line.label)
	return h.div.children(h.ul.children(model.lines.map(row)), total(h, model.total))
})
```

When the plain name is taken in the same scope, as a `row` that holds data, pick the name that says what's specific to this one, such as `failureRow`. Never shadow a name from an outer scope.

`effect-domain check-program` reads the types to find what draws: a function or fragment whose return type is an Effect UI node or builder, or an array of them, and a value of such a type. A `null`, `undefined`, `false` or text beside the node still counts. It fails one that its module keeps to itself and whose name is PascalCase or ends in `View` (`local-view-names`), unless it is a `Def.view` that ends in `View`. It leaves out parameters, the members of the object passed to `make`, such as `view` and `update`, and components.

### Name a view module's exports for the module

A view module is a module of the frontend that exports at least one view function and makes no component. Its name is its file's base name in PascalCase, so `orderRow.ts` is `OrderRow`. Its exports may also carry its folder's name in front, as `InventoryRow` in `inventory/row.ts`. Every export of a view module carries that name, the way Effect UI's kit names its own. Its `Button.ts` exports `Button` and `ButtonProps`, and its `Dialog.ts` exports `DialogTrigger`. Callers import these names as they are, and each one still says which module it comes from.

| Export of `orderRow.ts`           | Name                                             | Example                                     |
| --------------------------------- | ------------------------------------------------ | ------------------------------------------- |
| The main view function            | The module's name                                | `OrderRow`                                  |
| Any other view function           | The module's name, then what it draws            | `OrderRowTotal`, not `Total` or `totalView` |
| A type, constant or helper        | A name that holds the module's words, in order   | `OrderRowTone`, `toOrderRowClassName`       |
| A view function it doesn't export | What it draws, in camelCase, with no `View` part | `total`                                     |

Each exported view function starts with the module's name. In an Effect UI app, the module also exports its main view function, named like its file, as [Name a component or view module for what it draws](#name-a-component-or-view-module-for-what-it-draws) says.

A module that makes a component, with `Html.component`, `Component.make`, `Component.lazy` or `Component.provide`, also read through a package entry as `Ui.Component.make`, is a component module. Effect UI names its exports for it too, as its `NoteEditor.ts` exports `NoteEditor`, `NoteEditorNoDeps`, `NoteEditorMessage` and `NoteEditorEvents`:

| Export of `NoteEditor.ts`                  | Name                                  | Example                            |
| ------------------------------------------ | ------------------------------------- | ---------------------------------- |
| The component, with its Layers provided    | The module's name                     | `NoteEditor`                       |
| The component without its Layers           | The module's name, then `NoDeps`      | `NoteEditorNoDeps`                 |
| Its Schemas: Message, Model, Props, Events | The module's name, then the kind      | `NoteEditorMessage`, not `Message` |
| A view function it exports                 | The module's name, then what it draws | `NoteEditorToolbar`                |
| A Command or a mount it defines            | What it does, as Effect UI names it   | `SaveNote`                         |

`view-module-names` checks both tables.

### Import a component or view module by name

Import the exports of a component or view module by name, as Effect UI reads `Nav`, `NavMessage` and `Icon`. Never import the module as a namespace, and never rename one of its exports.

```ts
// Don't write
import * as OrderRow from "./orderRow"
import { OrderRow as Row } from "./orderRow"

// Write
import { OrderRow, OrderRowTotal } from "./orderRow"
```

Effect UI names every export for its module: its `Button.ts` exports `Button` and `ButtonProps`, and `NoteEditor.ts` exports `NoteEditor` and `NoteEditorMessage`. These exports already carry the module's name, so a namespace would repeat it, as in `OrderRow.OrderRowTotal` or `NoteEditor.NoteEditorMessage`.

```ts
import { NoteEditor, NoteEditorMessage } from "#notes/components/NoteEditor"
```

A folder's barrel re-exports a component or view module with a bare `export *` or by name, never with `export * as`:

```ts
export * from "./orderRow"
export { InvoiceCard, InvoiceCardHeader } from "./invoiceCard"
```

Code that imports through the barrel imports by name too. `import { OrderRow } from "#app/view"` is right, and `import * as View from "#app/view"` is not, because the barrel's view functions already carry their modules' names.

### What lint checks in view code

These rules run only when the project's frontend is Effect UI. That is when a `package.json` of the project or of its frontend depends on `@effect/ui`, or when `frontend.framework` in `architecture.config.ts` is `"effect-ui"`. Set it in an app that reads Effect UI from `effect/ui`: a dependency on `effect` doesn't say whether the app uses it. A view module is a file under `frontend.app`, `frontend.root` or `frontend.pages`, or any file of the project when the config sets none of them.

| Rule                        | Preset          | What it reports                                                                                                                                                                                                                                                   |
| --------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `view-function-names`       | `style.json`    | An exported view function whose name starts in lowercase. It checks function declarations, functions bound to a `const`, and function members of an object an exported `const` holds. Its message gives the module's name for a view module's exported functions. |
| `view-module-names`         | `style.json`    | An exported view function that doesn't start with the module's name. In a view module, any other export whose name doesn't hold the module's words. In a component module, a component, a Schema or a `NoDeps` export that doesn't start with it.                 |
| `view-module-named-imports` | `contexts.json` | `import * as` or `export * as` of a component or view module, `import * as` of a barrel that re-exports one, and an export of one renamed as it is imported or re-exported, directly or through a barrel.                                                         |

A view function the module keeps to itself is camelCase, and check-program checks it (`local-view-names`), as [Name what a module keeps to itself in camelCase](#name-what-a-module-keeps-to-itself-in-camelcase) says. The `init`, `update` and `view` members of the object passed to a component's `make`, and callbacks passed as arguments, keep their names. For a component or view module, and for what a barrel re-exports from one, `prefer-namespace-imports` reports nothing, `no-leaf-reexports` accepts a bare `export *` in an entry, and check-program doesn't read it as a namespace, even when `frontend.namespaceModules` lists it or it sits in a `presentation/` folder.

A module that holds the parts of one control, such as the title, the panel and the footer of a dialog, may be read through a namespace instead, as `DialogParts.Title`. List such modules in `frontend.partModules`, as globs, such as `"src/components/*Parts.ts"`. They stay camelCase, and their exports don't carry the module's name.

`view-module-named-imports` doesn't check a view module read through a barrel that another barrel re-exports as a namespace. After `export * as Views from "../view"` in one barrel, `import { Views } from "../kit"` and `Views.OrderRow` pass. Re-export the barrel with a bare `export *` instead.

## Namespaces

A namespace never takes a JavaScript global's name, which it would hide: a map of orders is `OrderMap`, not `Map` (`no-global-namespace-names`). Effect's `Array`, `Record`, and `String` are the exception.

Modules outside `domain/` that hold one concept and its operations are namespaces too, such as `presentation/*.ts`. `frontend.namespaceModules` in the config lists them. In an Effect UI app, every camelCase module below the app's root is one without being listed: query modules, numbers, CSV, forms and texts, read as `import * as QualityQueries from "#queries/qualityQueries"`. A module drawn with `h` never is, and neither is a test helper in `test/`. Their members don't repeat the module. A file whose one export takes its name, such as `notifyFailedPayment.ts`, is imported by name. check-program rejects a named import or re-export of a namespace file (`concept-namespace`).

Never rename a member of the project's own modules as it comes in. When a name collides, or reads badly without its module, import the module as a namespace and read the member through it:

```ts
// Don't write
import { Service as Orders, type Shape as OrdersShape } from "./Orders"

// Write
import * as Orders from "./Orders"

const program = Effect.gen(function* () {
	const orders: Orders.Shape = yield* Orders.Service
	return yield* orders.getById(id)
})
```

Lint's `prefer-namespace-imports` rejects `import { X as Y }` and `export { X as Y } from` when the module is the project's own: a relative path, a `#` import from `package.json`, a `paths` alias of `tsconfig.json`, or a workspace package. It also rejects `Service` or `Shape` imported by name, renamed or not. A view module of an Effect UI frontend is imported by name instead, as [Import a component or view module by name](#import-a-component-or-view-module-by-name) says. A package from `node_modules` may still be renamed, because a library such as a component kit is often read by name: `import { Menu as KitMenu } from "@acme/ui-kit"` beside the app's own `Menu`. `import { default as Order }` reads a default export, so the rule skips it. [Read a module by its own name](#read-a-module-by-its-own-name) says which name a namespace takes.

## Files

A file's name tells a reader what is inside before they open it. Finish the sentence "this file holds the …": if the answer needs more words than the name has, the name is too short. `bunx effect-domain check-naming` checks this section.

### Case

Name files and folders in PascalCase or camelCase, never kebab-case or snake_case. A file with one class, schema, or service is PascalCase (`Order.ts`). A module of functions is camelCase (`pageCount.ts`). In an Effect UI app, a module drawn with `h`, a component or a view module, is PascalCase and named for its main export: `orders/components/CheckoutForm.ts` exports `CheckoutForm`. Files `naming.exempt` lists keep the case their tool gives them.

### Name a file for its main export

A file with one main export takes its name, in the same case.

| Don't write           | Write                     | Because the file holds                |
| --------------------- | ------------------------- | ------------------------------------- |
| `domain/errors.ts`    | `Order.ts`                | each error with the concept it guards |
| `contract/HttpApi.ts` | `contract/OrderingApi.ts` | `OrderingApi`                         |
| `model/schema.ts`     | `Money.ts`, `Address.ts`  | two unrelated schemas, one per file   |

A file that holds a family is named for the family, and every export carries the family's words. Every export counts, helpers included.

### Name a helper module for what it builds

Name a module of related functions for what they produce or do, never for a bare category.

| Don't write                           | Write                      |
| ------------------------------------- | -------------------------- |
| `query.ts`                            | `OrderFilters.ts`          |
| `decode.ts`                           | `ResponseDecoders.ts`      |
| `helpers.ts`, `common.ts`, `types.ts` | the noun the helpers serve |

### Never repeat the folder's name in a file's name

A camelCase file never starts with its folder's name. The folder already says it, and a file that imports two modules of one name reads each with its folder's name, as [Read a module by its own name](#read-a-module-by-its-own-name) shows.

| Don't write                     | Write                  | Callers read it as |
| ------------------------------- | ---------------------- | ------------------ |
| `inventory/inventoryQueries.ts` | `inventory/queries.ts` | `Queries`          |
| `quality/qualityCsv.ts`         | `quality/csv.ts`       | `Csv`              |
| `api/apiError.ts`               | `api/error.ts`         | `ApiError`         |

The check compares whole camelCase words, so `orders/orderLines.ts` passes, because `order` is not `orders`. A test takes the new name with its module: `inventoryQueries.scene.test.ts` becomes `queries.scene.test.ts`. Two kinds of file keep the folder's words:

- A file may start with a glossary term that starts with the folder's words. In `preventive/`, `preventiveTaskForm.ts` names the preventive task, a term of `domain-model.json`, so it passes. `preventiveQueries.ts` fails, because no term is `preventive queries`.
- A PascalCase file, such as `ordering/OrderingApi.ts` or `components/form/FormField.ts`, is named for its one class, schema, service or component, which callers read by that name.
- In an Effect UI app, a file in a group folder of `components/` or `kit/`, as `components/form/formFields.ts`, keeps its full name. The group folder only sorts shared modules by topic, and callers from every feature read the file by its own name.

`effect-domain check-naming` fails a camelCase file that starts with its folder's words, and names the file it should be.

### Name a file for what it provides, never like its folder

A camelCase file never takes its folder's whole name. The folder names the module, so the file names what the module provides, such as `queries.ts`. No fixed name stands in for it.

| Don't write                         | Write             | Callers read it as |
| ----------------------------------- | ----------------- | ------------------ |
| `home/home.ts`, a module of queries | `home/queries.ts` | `Queries`          |

`effect-domain check-naming` fails a camelCase file whose name, up to its first dot, is its folder's name, and its tests. In an Effect UI app, a module drawn with `h` is PascalCase instead, as [Name a component or view module for what it draws](#name-a-component-or-view-module-for-what-it-draws) says.

### Read a module by its own name

A namespace import takes its module's own name: its file's name in PascalCase, or its folder's for an `index.ts`. `api/client.ts` is `Client`. A context's contract entry reads as its context: `import * as Inventory from "@acme/api/inventory/contract"`, for any entry of `entryFiles` in a folder of its own, such as `contract/index.ts`.

```ts
import * as Client from "./client"
```

When two imports of one file would read as the same name, each takes its parent folder's name in front. So does a module whose own name is a JavaScript global, as `api/error.ts` reads as `ApiError`, and an adapter, which shares its port's name, as `PostgresOrderStore` ([below](#name-ports-and-adapters-alike-and-the-folder-for-the-technology)). Nothing else does.

```ts
import * as InventoryQueries from "#app/inventory/queries"
import * as QualityQueries from "#app/quality/queries"
```

A barrel exports a namespace by its module's own name, and callers import it by that name:

```ts
// inventory/index.ts
export * as Queries from "./queries"

// a caller
import { Queries } from "#app/inventory"
```

A file that needs two barrels' `Queries` imports each through its module, named with its folder:

```ts
import * as CatalogQueries from "#app/catalog/queries"
import * as InventoryQueries from "#app/inventory/queries"
```

Each import has one right name. `prefer-namespace-imports` and check-program's `concept-namespace` reject `import * as ApiClient from "./client"` when no other import reads as `Client`, reject `import * as Queries` beside another `Queries`, and give the right line in their message. The same goes for `export * as`. A module's exports repeat neither its own name nor its name with its folder: `module-prefix` rejects `Queries.queriesFor` and `Queries.inventoryQueriesFor`. A PascalCase file reads as its own name, so `Order.ts` is `Order`.

### Never name a folder like a file beside it

`./model` and `./model/Order` must not point at unrelated code. Keep a slice's state in `model.ts` and its domain nouns in `domain/`.

### Keep `index.ts` for entries

`index.ts` means "this is the way in". Use it only for a context entry, a slice entry, or a page. Anywhere else, name the file for what it holds: `api/baseUrl.ts`, not `api/index.ts`.

### Give each module in a package its own name

Two modules in one package never read as the same name. The check counts a camelCase module's folder, so `inventory/queries.ts` and `catalog/queries.ts` are `InventoryQueries` and `CatalogQueries` and may both exist. `inventory/partSearch.ts` and `inventoryPart/search.ts` both read as `InventoryPartSearch`, and `effect-domain check-naming` fails them. A PascalCase file reads as its own name, so two `Order.ts` files in one package fail, and so do two components named `DeleteDialog.ts` in two features of one app: a page that imports both by name couldn't tell them apart, so each takes a name of its own, as `CatalogDeleteDialog.ts`. Ports and their adapters repeat on purpose (below), and so do the role files of a frontend program split by role: `model.ts`, `message.ts`, `update.ts`, `view.ts`, `command.ts` or `commands.ts`, `query.ts` for its queries, `mutation.ts` for the saves it sends, `form.ts` for its form, `program.ts` for the code that wires it to its runtime, and `subscription.ts` or `subscriptions.ts`. Each frontend slice repeats its `client.ts`, `atoms.ts` and `runtime.ts`.

### Name a component or view module for what it draws

In an Effect UI app, a module drawn with `h` is named as Effect UI names its own: PascalCase, after its main export. A component module makes a component, with `Html.component`, `Component.make`, `Component.lazy` or `Component.provide`. A view module exports a view function, one whose first parameter is a view builder. Both draw with `h`, and callers import both by name.

| Don't write                           | Write                                   | Its main export |
| ------------------------------------- | --------------------------------------- | --------------- |
| `inventory/partSheet/component.ts`    | `inventory/components/PartSheet.ts`     | `PartSheet`     |
| `components/listRow.ts`               | `components/ListRow.ts`                 | `ListRow`       |
| `components/Chart.ts` with no `Chart` | `components/Chart.ts` exporting `Chart` | `Chart`         |

Its tests sit beside it, named for it: `PartSheet.scene.test.ts`, `PartSheet.story.test.ts`, `PartSheet.play.test.ts` and `PartSheet.test.ts`. Pure modules, such as query modules, numbers, CSV, forms and texts, stay camelCase and are read through a namespace, so the line between the two styles is the line between drawing and logic.

`effect-domain check-naming` fails a module drawn with `h` that is camelCase, or that doesn't export its file's name. It finds such a module from its code, so no config lists it. A module that draws only through view functions it keeps to itself is no view module, and the check can't see it.

### Lay out an Effect UI app

An Effect UI app follows the layout of Effect UI's guide, « Organizing an app ». `frontend.app` in `architecture.config.ts` names its root, and `frontend.features` lists its features, one folder each:

```txt
App.ts                  the root component: the one module that imports pages
routes.ts               the app's routes, which pages build links from
navigation.ts           Router.navigable over the routes
entry.client.ts         the browser entry, with platform Layers only
entry.server.ts         the server entry
translations.ts         the language table
styles.css
domain/                 Schemas, pure functions and Query tags that features share
queries/                every Query, as queries/orderingQueries.ts
kit/                    unstyled headless components no feature owns
components/             styled components and views that several features or pages use
pages/                  one file per screen, in folders that mirror the URL
api/                    what every service shares, such as its HTTP client
test/                   test helpers and fixtures
ordering/               a feature: its services/, its components/, and its pure modules
```

`frontend.rootFiles`, as globs, and `frontend.rootFolders` change the root's lists when the defaults above don't fit. The root also holds tests, such as `App.scene.test.ts`.

When the features would crowd the root, `frontend.featuresFolder` names one root folder that holds them all, as `features/`. Every folder in it is a feature, as `features/ordering/`, with no list to keep, and the rules below read it as they read a feature at the root.

When features build on each other, as the sheet of an order that shows the stock of its parts, set `frontend.featuresShareComponents` to `true`. A feature may then import the components of another one, so each component stays in the folder of the feature it is about, however many use it. `components/` holds only what is about no feature, such as buttons and labels.

Which folder a module goes in:

- A module only one feature uses goes in that feature's folder. If it draws with `h`, it goes in the feature's `components/`.
- A component or view that several features or pages use goes in `components/`, which may group its files by topic, as `components/form/`. One that is unstyled and that no feature owns goes in `kit/`.
- A Schema, a type or a Query tag that several features share goes in `domain/`.
- A Query goes in its feature's module in `queries/`, wherever it is read.
- A page holds only its screen's component. What it draws lives in a feature or in `components/`.

Pages mirror the URL. A page file is `<Name>Page.ts`, makes its page component, exports it by that name, and sits in the folder its route's static segments name: `/parts` and `/parts/:id` are `pages/parts/`, `/parts/new` is `pages/parts/new/`, and `/` is `pages/` itself. A param segment gets no folder. One page file serves each screen, so a route that reopens a screen another route draws is served by that route's page, which sits in the folder of one of its routes. The check reads the routes from the `Route.make("…")` calls in `routes.ts`, and only paths written as string literals.

Which folder imports which:

- `domain/` imports packages and other `domain/` modules only.
- `queries/` imports `domain/`, `routes.ts`, services and the pure modules of features, never a module drawn with `h`.
- A feature never imports another feature's `components/`, unless `frontend.featuresShareComponents` is `true`. Even then, no two files import each other in a circle, which `effect-domain check-circular` checks.
- `components/` never imports a feature's `components/`.
- Only `App.ts` imports pages, so a page never imports another page. Pages link to each other through `routes.ts`.

Tests may import what they test, pages included.

`effect-domain check-naming` checks the root's lists, where a module drawn with `h` sits, and the pages' names and folders. `effect-domain check-program` checks the imports (`domain-import`, `query-import`, `feature-components-import`, `page-import`), that a page module makes no component but its page and declares no view function (`page-module`), and that a Query, made with `Query.Service`, `Query.InfiniteService`, `Query.StreamService` or `Query.make`, sits in `queries/` (`query-placement`). The checks read only module-level declarations, so a component made inside a function goes unseen, and so does an import through a barrel that re-exports a page.

### Lay out an Effect UI app in slices

Effect UI's later guide, « Project structure », has one folder per domain type instead of one per feature, called a slice. `frontend.slices` in `architecture.config.ts` lists the slices, such as `["orders", "stock-moves"]`, and turns it on. The rules below replace those of the same folders above:

```txt
App.ts, routes.ts, navigation.ts, entry.client.ts, entry.server.ts, styles.css
domain/orders/          the Schemas and pure functions of a slice, and no file directly in domain/
components/             what is about several slices, and what needs the app's texts or domain without being about one
components/ui/          styled components that know nothing of the app, such as a button or a dialog
presentation/           labels, forms and notices about no slice, such as the errors of a form's fields
kit/                    unstyled components and browser helpers that know nothing of the app
pages/stock-moves/      one file per screen, in folders named as the URL writes them
server/                 what only the server runs
orders/services/        a slice: the services of its type
orders/queries/         a file per Query that returns its type, as orders/queries/GetOrder.ts
orders/presentation/    the labels, forms and notices that several of its screens use
orders/components/      what it draws
```

- A root folder is one of `frontend.rootFolders` or a slice the config lists, so a new slice is a choice someone made. `frontend.slices: true` takes any other folder as a slice instead. A slice is named for its domain type, in lowercase words joined with hyphens, as every folder of the app is. Files keep camelCase or PascalCase.
- A slice holds only `services/`, `queries/`, `presentation/` and `components/`. What is pure and about the data alone goes in its folder of `domain/`. A helper sits beside the file it serves.
- `presentation/` is no folder of the guide. `domain/` can't import the texts, the routes or `kit/`, so logic that needs them and serves several screens has nowhere else to go: the labels of a status, the rules and the state of a form, the words of a notice. It draws nothing and defines no Command, and takes only types from a `components/`, `components/ui/` aside. A module of a `components/` that draws nothing is used by the components beside it only.
- A folder in a `components/` is one component split into several files, as `orders/components/order-sheet/`, or components that share files only they use. Nothing else is grouped: a folder by topic, such as `components/form-fields/`, hides which slice a component is about.
- Fixtures and helpers that several tests share sit outside the app, as `test/` beside `src/`.
- A Query goes in the slice of the type it returns.
- The usual direction of imports is `domain/`, then slices, then `components/`, then `pages/`, then `App.ts`. Slices import each other, components included, and `components/` imports slices. No two files import each other in a circle, which `effect-domain check-circular` checks.
- A slice uses a module of `components/` or the root's `presentation/` only when that module uses no slice, directly or through another one. Otherwise, move that module to the slice it is about, or give it what it reads from the slice as a prop.
- `components/ui/` holds the styled components that are about no slice, such as a button, a dialog or a chart, with the helpers only they need. It imports packages, `kit/` and itself only. One that needs a text or a domain type takes it as an argument, or goes in `components/`. It is flat, and the one folder of `components/` that isn't a component of its own.
- `kit/` holds what has no look: unstyled components and browser helpers. It sets no class, and imports packages and other `kit/` modules only.
- `server/` imports `domain/`, the root's files but `App.ts`, and the services of slices.
- Only the root's files import `App.ts`.
- Each route's screen is a page in `pages/`, which is what `App.ts` loads, even when the page only draws a list that another screen shares.
- `frontend.pureFolders` lists the other root folders that hold no app code, such as `texts/` for the wording. They import `domain/` and each other only.
- A page folder keeps the URL's segments, as `pages/stock-moves/` for `/stock-moves/:id`. What only that page uses, such as its Commands, sits beside it if it doesn't draw with `h`.

`check-naming` checks the folders' names, what a slice and `domain/` hold, and the pages. `check-program` checks the imports (`kit-import`, `styled-import`, `slice-component-import`, `server-import`, `app-import` and `pure-folder-import`, besides those above), that `App.ts` loads its screens from `pages/` (`route-page`), that no folder of a `components/` sorts by topic (`component-folder`), that `kit/` sets no class (`kit-style`), what `presentation/` holds (`presentation-module`, `presentation-import`), that logic another folder uses sits outside `components/` (`component-logic`), and that each Query has a file of its own in a slice. `check-naming` also fails when the app imports Effect UI but no `package.json` names it and `frontend.framework` isn't set, since every check of the layout would then be skipped.

### Add the kind when the noun alone misleads

A bare domain noun claims to be the thing itself. When the file holds something about the noun, say what: `ProductCatalog.ts` is the service that lists products.

### Name ports and adapters alike, and the folder for the technology

A port in `application/` is named for its capability. Each adapter takes the same file name, in a folder named for its technology:

```txt
application/OrderStore.ts                 the port
infrastructure/Postgres/OrderStore.ts     the Postgres adapter
infrastructure/Demo/OrderStore.ts         the in-memory adapter
```

An adapter shares its port's name, so its namespace always puts the technology folder's name first: `import * as PostgresOrderStore from "../infrastructure/Postgres/OrderStore"`. `prefer-namespace-imports` asks for that name even when the file imports no port of the same name.

### Scripts, fixtures, and translations

- A command-line script lives in a folder `cliFolders` lists, named verb first: `cli/importOrders.ts` runs as `bun run import:orders`.
- Recorded data lives in a `fixtures/` folder.
- A translation from another context is named for its direction: `FromBilling.ts` in the context that reads, `ToBilling.ts` in the context that writes.

### Words the glossary retires

A word in a term's `retire` list in `domain-model.json` fails `check:naming` in code, comments, and file names. It matches whole words in any case: `Cart` fails `guestCart` and `cart_total`, but not `shoppingcart`. A phrase matches across spaces but not punctuation. `naming.outsideWords` in the config lists files where another tool spells a retired word for you, and `naming.wireNames` lists bare field names that keep their wire spelling.

### Tests

A test is `<module>.test.ts` beside its module. A component's Scene, Story and Play tests are `<Module>.scene.test.ts`, `<Module>.story.test.ts` and `<Module>.play.test.ts`, beside it. `naming.orphanTests` lists the exceptions, such as a test that compares two modules. [TESTING.md](TESTING.md) says what to test and how.

### Opt-in checks for UI code

- `naming.sharedHooks` names the one folder that may group shared hooks. Any other `hooks/` folder fails, so a hook sits beside the components that use it.
- `naming.componentPrefixes` maps each `ui/` folder to the words its components start with. A new `ui/` folder fails until it declares a prefix.
