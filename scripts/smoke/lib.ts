/**
 * Pure helpers for the deployed smoke test (`pnpm smoke`). No I/O here, so the rules that decide
 * pass / fail are unit-tested (tests/smoke.unit.test.ts).
 */

export type CheckStatus = "pass" | "fail" | "warn" | "skip";

export interface Check {
  name: string;
  status: CheckStatus;
  detail?: string;
}

export interface NetworkRow {
  method: string;
  url: string;
  /** null when the request never got a response. */
  status: number | null;
  ms: number | null;
  /** Response body bytes on the wire. */
  bytes: number | null;
  failure?: string;
}

export interface RouteObservation {
  finalUrl: string;
  text: string;
  network: NetworkRow[];
  consoleErrors: string[];
  pageErrors: string[];
  blockedWrites: string[];
}

/** One API request as a request rule sees it: the path from `/api/` on, and the query. */
export interface ApiCall {
  path: string;
  params: URLSearchParams;
}

/** A request pattern a route's mount must show; a rule that does not hold fails the route. */
export interface RequestRule {
  /** What the route must do, named in the failure. */
  expect: string;
  holds: (calls: ApiCall[]) => boolean;
}

export interface RouteExpectation {
  mustContain: string[];
  maxApiRequests: number;
  requestRules?: RequestRule[];
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const TOKEN_REFRESH_PATH = "/api/token/refresh/";

/** Responses that fail by design in a JWT-only browser session (no Django session cookie). */
export const EXPECTED_FAILURES = [
  { method: "GET", pathSuffix: "/api/token/from-session/", status: 403 },
];

export const LOADING_TEXT = "読み込み中";
export const ERROR_TEXT = "失敗しました";
export const MIN_TEXT_LENGTH = 40;
/** A cancelled request (navigation, AbortController) is not a failure. */
const ABORTED = "net::ERR_ABORTED";
/** The browser logs one of these per failed response; the network rule already judges those. */
const RESOURCE_CONSOLE_ERROR = "Failed to load resource";

const pathOf = (url: string) => new URL(url).pathname;

/** The smoke test is read-only: only safe methods, plus the SPA's own JWT refresh. */
export function isSafeRequest(method: string, url: string): boolean {
  if (SAFE_METHODS.has(method)) return true;
  return method === "POST" && pathOf(url).endsWith(TOKEN_REFRESH_PATH);
}

export function isExpectedFailure(row: NetworkRow): boolean {
  return EXPECTED_FAILURES.some(
    (expected) =>
      row.method === expected.method &&
      row.status === expected.status &&
      pathOf(row.url).endsWith(expected.pathSuffix),
  );
}

export const isApiRequest = (row: NetworkRow) => pathOf(row.url).includes("/api/");

/** The API requests of a mount, stage prefix dropped (`/prod/api/x/` → `/api/x/`). */
export function apiCalls(network: NetworkRow[]): ApiCall[] {
  return network.filter(isApiRequest).map((row) => {
    const url = new URL(row.url);
    return { path: url.pathname.slice(url.pathname.indexOf("/api/")), params: url.searchParams };
  });
}

/** Rule: exactly one call to `path`, and that call has `params` (see `callsTo`). */
export const exactlyOne = (
  path: string,
  params: Record<string, string | true> = {},
): RequestRule["holds"] => {
  return (calls) => callsTo(calls, path).length === 1 && callsTo(calls, path, params).length === 1;
};

/** Rule: at least one call to `path`, and every call has `params`. */
export const everyCallHas = (
  path: string,
  params: Record<string, string | true>,
): RequestRule["holds"] => {
  return (calls) => {
    const all = callsTo(calls, path);
    return all.length > 0 && callsTo(all, path, params).length === all.length;
  };
};

/** Rule: no call whose path matches. */
export const noCallTo =
  (path: string | RegExp): RequestRule["holds"] =>
  (calls) =>
    !calls.some((call) => (typeof path === "string" ? call.path === path : path.test(call.path)));

/** Calls to `path` whose query has every `params` entry (`true`: present with any value). */
export function callsTo(
  calls: ApiCall[],
  path: string,
  params: Record<string, string | true> = {},
): ApiCall[] {
  return calls.filter(
    (call) =>
      call.path === path &&
      Object.entries(params).every(([name, value]) =>
        value === true ? call.params.has(name) : call.params.get(name) === value,
      ),
  );
}

function isFailedRequest(row: NetworkRow): boolean {
  if (isExpectedFailure(row)) return false;
  if (row.failure !== undefined) return !row.failure.includes(ABORTED);
  return (row.status ?? 0) >= 400;
}

function duplicateUrls(network: NetworkRow[]): string[] {
  const counts = new Map<string, number>();
  for (const row of network) {
    const key = `${row.method} ${row.url}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].filter(([, count]) => count > 1).map(([key]) => key);
}

const listed = (items: string[], limit = 3) =>
  items.slice(0, limit).join(" | ") + (items.length > limit ? ` (+${items.length - limit})` : "");

/** Problems fail the route; warnings are reported without failing it. */
export function evaluateRoute(
  observation: RouteObservation,
  expectation: RouteExpectation,
): { problems: string[]; warnings: string[] } {
  const { finalUrl, network, consoleErrors, pageErrors, blockedWrites } = observation;
  const text = observation.text.trim();
  const problems: string[] = [];
  const warnings: string[] = [];

  if (pathOf(finalUrl).endsWith("/login")) problems.push("redirected to login");
  if (text.includes(LOADING_TEXT)) problems.push(`still ${LOADING_TEXT}`);
  if (text.includes(ERROR_TEXT)) problems.push(`error message shown (${ERROR_TEXT})`);
  if (text.length < MIN_TEXT_LENGTH) problems.push(`near-empty page (${text.length} chars)`);
  const missing = expectation.mustContain.filter((expected) => !text.includes(expected));
  if (missing.length > 0) problems.push(`missing text: ${listed(missing)}`);

  const failed = network.filter(isFailedRequest);
  if (failed.length > 0) {
    const lines = failed.map((row) => `${row.method} ${row.url} → ${row.status ?? row.failure}`);
    problems.push(`${failed.length} failed request(s): ${listed(lines)}`);
  }
  if (blockedWrites.length > 0) {
    problems.push(`${blockedWrites.length} write request(s) blocked: ${listed(blockedWrites)}`);
  }
  const scriptErrors = consoleErrors.filter((line) => !line.includes(RESOURCE_CONSOLE_ERROR));
  if (scriptErrors.length > 0) {
    problems.push(`${scriptErrors.length} console error(s): ${listed(scriptErrors)}`);
  }
  if (pageErrors.length > 0) {
    problems.push(`${pageErrors.length} uncaught error(s): ${listed(pageErrors)}`);
  }

  const calls = apiCalls(network);
  const broken = (expectation.requestRules ?? []).filter((rule) => !rule.holds(calls));
  for (const rule of broken) problems.push(`request rule: ${rule.expect}`);

  const apiRequests = calls.length;
  if (apiRequests > expectation.maxApiRequests) {
    warnings.push(`${apiRequests} API requests (budget ${expectation.maxApiRequests})`);
  }
  const duplicates = duplicateUrls(network);
  if (duplicates.length > 0) {
    warnings.push(`${duplicates.length} duplicate request(s): ${listed(duplicates)}`);
  }
  return { problems, warnings };
}

/** KEY=VALUE lines of a dotenv file; `export ` prefixes and surrounding quotes are dropped. */
export function parseEnvFile(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match) continue;
    values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return values;
}

/**
 * path → HTTP methods declared in an OpenAPI YAML file (docs/openapi.yaml).
 *
 * Reads the two indentation levels under `paths:` directly; the repository has no YAML parser
 * dependency and the generated file's layout is stable.
 */
export function specOperations(openapiYaml: string): Record<string, string[]> {
  const operations: Record<string, string[]> = {};
  let inPaths = false;
  let current: string | null = null;
  for (const line of openapiYaml.split("\n")) {
    if (/^\S/.test(line)) {
      inPaths = line.startsWith("paths:");
      continue;
    }
    if (!inPaths) continue;
    const path = line.match(/^ {2}(\/\S*):\s*$/);
    if (path) {
      current = path[1];
      operations[current] = [];
      continue;
    }
    const method = line.match(/^ {4}(get|post|put|patch|delete):\s*$/);
    if (method && current) operations[current].push(method[1]);
  }
  return operations;
}

/** Does the deployed schema have every path the UI's client was generated from? */
export function evaluateSchema(
  specPaths: string[],
  deployedPaths: string[],
): Pick<Check, "status" | "detail"> {
  // An empty list would pass every comparison below: the spec file or its parser changed.
  if (specPaths.length === 0) return { status: "fail", detail: "docs/openapi.yaml: no paths read" };
  if (deployedPaths.length === 0) return { status: "fail", detail: "deployed schema has no paths" };
  const missing = specPaths.filter((path) => !deployedPaths.includes(path));
  if (missing.length > 0) {
    return { status: "fail", detail: `${missing.length} not deployed: ${listed(missing, 5)}` };
  }
  const extra = deployedPaths.filter((path) => !specPaths.includes(path)).length;
  return {
    status: "pass",
    detail:
      `${specPaths.length} paths` +
      (extra > 0 ? `; ${extra} deployed path(s) the UI spec does not have yet` : ""),
  };
}

/**
 * Problems with the project-status slideshow: `titles` are the slides seen while pressing
 * ArrowRight, `projectNames` the active projects the API returned.
 */
export function slideshowProblems(titles: string[], projectNames: string[]): string[] {
  const unknown = titles.filter((shown) => !projectNames.includes(shown));
  if (unknown.length > 0) return [`${unknown.length} slide(s) not in the API list: ${unknown[0]}`];
  // One active project is one slide: there is nothing to advance to.
  if (titles.length < 2 && projectNames.length > 1) {
    return ["slideshow did not advance on ArrowRight"];
  }
  return [];
}

export const errorMessage = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split("\n")[0];

/** A check that throws is a failed check: the checks after it still run and the summary prints. */
export async function checksOrFailure(name: string, run: () => Promise<Check[]>): Promise<Check[]> {
  try {
    return await run();
  } catch (error) {
    return [{ name, status: "fail", detail: `did not finish: ${errorMessage(error)}` }];
  }
}

/** GET endpoints that need no path parameter: the ones a smoke test can call as they are. */
export function parameterlessGetPaths(operations: Record<string, string[]>): string[] {
  return Object.entries(operations)
    .filter(([path, methods]) => methods.includes("get") && !path.includes("{"))
    .map(([path]) => path);
}

/** The React Router manifest file named in an SPA shell or a tarball listing. */
export function manifestName(text: string): string | null {
  return text.match(/manifest-[A-Za-z0-9_-]+\.js/)?.[0] ?? null;
}

/** Release asset for the deployed stage: `/prod` → kippo-ui-build-prod.tar.gz (kippo `update_ui`). */
export function releaseAssetName(baseUrl: string): string {
  const stage = pathOf(baseUrl).replace(/^\/+|\/+$/g, "");
  return stage ? `kippo-ui-build-${stage}.tar.gz` : "kippo-ui-build.tar.gz";
}

/** File-name-safe label for a route; UUIDs collapse to `ID`. */
export function routeLabel(path: string): string {
  const label = path
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "ID")
    .replace(/^\/+|\/+$/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "_");
  return label || "index";
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function formatCheck(check: Check): string {
  return `${check.status.toUpperCase().padEnd(4)}  ${check.name}${check.detail ? `  -- ${check.detail}` : ""}`;
}
