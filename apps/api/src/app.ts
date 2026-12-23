import { cors } from "@elysia/cors";
import {
  ApiErrorSchema,
  CreateTodoSchema,
  TodoIdParamsSchema,
  TodoListSchema,
  TodoSchema,
  UpdateTodoSchema,
} from "@neotamia/monorepo-template-contracts";
import type { TodoRepository } from "@neotamia/monorepo-template-database";
import { Elysia, NotFound, ParseError, ValidationError, setupTypebox } from "elysia";
import { log } from "./logger";

// Routes use the shared TypeBox contracts instead of Elysia's `t`, so a bundled build would drop
// Elysia's implicit TypeBox registration and fail to compile validated routes.
setupTypebox();

export interface AppDependencies {
  corsOrigins: (string | RegExp)[];
  isDatabaseReady: () => Promise<boolean>;
  todos: TodoRepository;
}

const notFound = { code: "TODO_NOT_FOUND", message: "Todo not found" } as const;

export function createApp(dependencies: AppDependencies) {
  const requests = new WeakMap<Request, { requestId: string; startedAt: number }>();
  const errorBody = (request: Request, code: string, message: string) => ({
    code,
    message,
    requestId: requests.get(request)?.requestId,
  });

  return new Elysia()
    .onRequest(({ request, set }) => {
      const requestId = crypto.randomUUID();
      requests.set(request, { requestId, startedAt: performance.now() });
      set.headers["x-request-id"] = requestId;
    })
    .onError(({ error, request, status }) => {
      // Response validation failures (status 500) are server bugs and fall through to the generic error.
      if (error instanceof ValidationError && error.status === 422)
        return status(422, errorBody(request, "VALIDATION_ERROR", "Invalid request"));
      if (error instanceof ParseError) return status(400, errorBody(request, "PARSE_ERROR", "Invalid request body"));
      if (error instanceof NotFound) return status(404, errorBody(request, "NOT_FOUND", "Route not found"));
      log("error", "request.failed", {
        requestId: requests.get(request)?.requestId,
        errorType: error instanceof Error ? error.name : "UnknownError",
      });
      return status(500, errorBody(request, "INTERNAL_ERROR", "Internal server error"));
    })
    .onAfterResponse(({ request, responseValue, route, set }) => {
      const context = requests.get(request);
      log("info", "request.completed", {
        requestId: context?.requestId,
        method: request.method,
        route: route ?? "unmatched",
        status:
          responseValue instanceof Response ? responseValue.status : typeof set.status === "number" ? set.status : 200,
        durationMs: Math.round(performance.now() - (context?.startedAt ?? performance.now())),
      });
    })
    .use(
      cors({
        origin: dependencies.corsOrigins,
        exposeHeaders: ["x-request-id"],
        // @elysia/cors 2 no longer allows credentials by default; keep the 1.x response headers.
        credentials: true,
      })
    )
    .get("/health", () => ({ status: "ok" as const }))
    .get("/ready", async ({ request, status }) => {
      const ready = await dependencies.isDatabaseReady();
      return ready
        ? { status: "ready" as const }
        : status(503, errorBody(request, "NOT_READY", "Database unavailable"));
    })
    .group("/api/v1/todos", app =>
      app
        .get("/", { response: TodoListSchema }, () => dependencies.todos.list())
        .get(
          "/:id",
          { params: TodoIdParamsSchema, response: { 200: TodoSchema, 404: ApiErrorSchema } },
          async ({ params, request, status }) =>
            (await dependencies.todos.findById(params.id)) ??
            status(404, errorBody(request, notFound.code, notFound.message))
        )
        .post("/", { body: CreateTodoSchema, response: { 201: TodoSchema } }, async ({ body, status }) =>
          status(201, await dependencies.todos.create({ title: body.title.trim() }))
        )
        .patch(
          "/:id",
          {
            body: UpdateTodoSchema,
            params: TodoIdParamsSchema,
            response: { 200: TodoSchema, 404: ApiErrorSchema },
          },
          async ({ body, params, request, status }) => {
            const todo = await dependencies.todos.update(params.id, {
              ...body,
              ...(body.title === undefined ? {} : { title: body.title.trim() }),
            });
            return todo ?? status(404, errorBody(request, notFound.code, notFound.message));
          }
        )
        .delete(
          "/:id",
          { params: TodoIdParamsSchema, response: { 404: ApiErrorSchema } },
          async ({ params, request, status }) =>
            (await dependencies.todos.remove(params.id))
              ? new Response(null, { status: 204 })
              : status(404, errorBody(request, notFound.code, notFound.message))
        )
    );
}
