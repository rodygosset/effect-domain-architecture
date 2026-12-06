import { Query } from "@effect/ui"

/** Fails check-program: a Query lives in queries/, as queries/cartQueries.ts. */
export class GetLine extends Query.Service<GetLine>()("GetLine", {}) {}
