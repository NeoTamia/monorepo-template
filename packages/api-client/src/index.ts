import { treaty } from "@elysia/eden";
import type { App } from "@neotamia/monorepo-template-api";

export type { App };
export type ApiClient = ReturnType<typeof treaty<App>>;

const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

// Turns the timestamps the contracts declare with DateTimeSchema back into Date objects. Only keys ending in
// `At` are revived: Eden's own parseDate would also turn free text such as a "2026-12-25" title into a Date.
function reviveTimestamps(key: string, value: unknown) {
  return typeof value === "string" && key.endsWith("At") && ISO_DATE_TIME.test(value) ? new Date(value) : value;
}

// Typed Eden client. `App` comes from the declarations the API build writes (apps/api/dist/index.d.ts),
// so consumers need no path alias into the API sources. Eden lives here rather than in each app: an
// app that also declares the Vue compiler's TypeScript 6 would install a second Elysia whose types
// no longer match the API's.
export function createApiClient(baseURL: string): ApiClient {
  return treaty<App>(baseURL, {
    parseDate: false,
    // Eden returns whatever this hook gives as `data`, even for an error status, so only successful JSON
    // bodies are parsed here. Problem documents and empty bodies fall through to Eden's own parsing.
    async onResponse(response) {
      if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "application/json") return;
      return JSON.parse(await response.text(), reviveTimestamps);
    },
  });
}

// Returns the success body, or throws the EdenFetchError that carries the status and problem document.
export async function unwrap<T>(request: Promise<{ data: T; error: null } | { data: null; error: unknown }>) {
  const { data, error } = await request;
  if (error) throw error;
  return data as T;
}
