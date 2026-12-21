/**
 * kiconia-kippo-listener integration (monkut/kippo-ui#139).
 *
 * The listener attributes meeting transcript to the project in focus. The project-status
 * slideshow reports the displayed project to it so the facilitator no longer mirrors every
 * slide change by hand. URL + key come from the organization (kiconiaworks/kippo#66, via
 * GET /api/organizations/), never from build-time env or hand-entered browser storage.
 */

export interface ListenerConfig {
  url: string;
  apiKey: string;
}

/** POST outcome, surfaced as the badge state in the slideshow header. */
export type ListenerFocusResult = "ok" | "no-session" | "not-listed" | "error";

/** セッション終了 outcome. "no-session" = nothing was open (already ended or auto-closed). */
export type ListenerCloseResult = "closed" | "no-session" | "error";

export const LISTENER_FOCUS_SYNC_STORAGE_KEY = "listenerFocusSync";
export const LISTENER_FOCUS_PATH = "/sessions/current/focus";
export const LISTENER_CLOSE_PATH = "/sessions/current/end";
export const LISTENER_REQUEST_TIMEOUT_MS = 5000;
/** Pause before each retry of a focus POST the listener could not take (busy, cold, network). */
export const LISTENER_FOCUS_RETRY_DELAYS_MS = [500, 1500] as const;

/** Throttled (429), timed out (408) or a server fault: the listener may take the same POST a moment later. */
const isRetryableStatus = (status: number): boolean =>
  status === 408 || status === 429 || status >= 500;

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export interface ListenerFocusOptions {
  /** Aborted when the slide changes: stops the retries so an older slide never lands after a newer one. */
  signal?: AbortSignal;
  sleep?: (ms: number) => Promise<void>;
}

interface OrganizationLike {
  id?: unknown;
  listener_api_url?: unknown;
  listener_api_key?: unknown;
}

/**
 * organization id → listener config, for organizations that have a listener URL.
 * Reads the org-list payload defensively: the endpoint returns `{organizations}` at runtime
 * (typed as `{results}`), and the two listener fields exist only on kippo ≥ #66.
 */
export function extractListenerConfigs(data: unknown): Record<string, ListenerConfig> {
  const payload = data as {
    organizations?: OrganizationLike[];
    results?: { organizations?: OrganizationLike[] }[];
  };
  const organizations = Array.isArray(payload?.organizations)
    ? payload.organizations
    : Array.isArray(payload?.results)
      ? payload.results.flatMap((r) => r.organizations ?? [])
      : [];
  const configs: Record<string, ListenerConfig> = {};
  for (const organization of organizations) {
    const id = typeof organization.id === "string" ? organization.id : "";
    const url =
      typeof organization.listener_api_url === "string" ? organization.listener_api_url.trim() : "";
    const apiKey =
      typeof organization.listener_api_key === "string" ? organization.listener_api_key : "";
    if (id && url) configs[id] = { url: url.replace(/\/+$/, ""), apiKey };
  }
  return configs;
}

/** Per-browser on/off switch; default on. Only a convenience, so storage failures are ignored. */
export function readFocusSyncEnabled(): boolean {
  try {
    return localStorage.getItem(LISTENER_FOCUS_SYNC_STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function writeFocusSyncEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(LISTENER_FOCUS_SYNC_STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    // ignore: private mode / blocked storage
  }
}

/**
 * Tell the listener which project is on screen. Fire-and-forget semantics: never throws,
 * never blocks navigation. 404 = no open session on the listener, the normal state outside a
 * meeting. 409 = the project is not in the open session (added in kippo after it started); the
 * listener keeps that talk unassigned. A throttled (429), timed-out or failed POST is retried
 * after each of LISTENER_FOCUS_RETRY_DELAYS_MS (kiconia-kippo-listener#42) until `signal` aborts.
 */
export async function postListenerFocus(
  config: ListenerConfig,
  projectId: string,
  fetchImpl: typeof fetch = fetch,
  { signal, sleep = defaultSleep }: ListenerFocusOptions = {},
): Promise<ListenerFocusResult> {
  for (let attempt = 0; ; attempt++) {
    const result = await postListenerFocusOnce(config, projectId, fetchImpl, signal);
    if (result !== "retry") return result;
    if (attempt >= LISTENER_FOCUS_RETRY_DELAYS_MS.length || signal?.aborted) return "error";
    await sleep(LISTENER_FOCUS_RETRY_DELAYS_MS[attempt]);
    if (signal?.aborted) return "error";
  }
}

async function postListenerFocusOnce(
  config: ListenerConfig,
  projectId: string,
  fetchImpl: typeof fetch,
  signal: AbortSignal | undefined,
): Promise<ListenerFocusResult | "retry"> {
  const timeout = AbortSignal.timeout(LISTENER_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(`${config.url}${LISTENER_FOCUS_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": config.apiKey },
      body: JSON.stringify({ project_id: projectId, source: "ui" }),
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    });
    if (response.ok) return "ok";
    if (response.status === 404) return "no-session";
    if (response.status === 409) return "not-listed";
    return isRetryableStatus(response.status) ? "retry" : "error";
  } catch {
    return signal?.aborted ? "error" : "retry";
  }
}

/**
 * End the listener's open session (セッション終了 in the slideshow header). The listener ends
 * it at once without summarising; its capture client stops at the next transcript POST, and
 * pending talk can still be summarised on the dashboard. Never throws.
 */
export async function closeListenerSession(
  config: ListenerConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<ListenerCloseResult> {
  try {
    const response = await fetchImpl(`${config.url}${LISTENER_CLOSE_PATH}`, {
      method: "POST",
      headers: { "X-API-Key": config.apiKey },
      signal: AbortSignal.timeout(LISTENER_REQUEST_TIMEOUT_MS),
    });
    if (response.ok) return "closed";
    if (response.status === 404) return "no-session";
    return "error";
  } catch {
    return "error";
  }
}
