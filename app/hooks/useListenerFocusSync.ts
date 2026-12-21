import { useEffect, useState } from "react";
import { type ListenerConfig, postListenerFocus } from "~/lib/listener";

export type ListenerSyncState =
  | "off"
  | "pending"
  | "synced"
  | "no-session"
  | "not-listed"
  | "error";

export const LISTENER_FOCUS_DEBOUNCE_MS = 300;

/**
 * Report the displayed project to the listener whenever it changes (debounced so a fast
 * arrow-key run posts only the slide the facilitator lands on). "off" when there is no
 * listener for the project's organization or the facilitator switched sync off.
 * The setter lets the caller record an outcome outside a focus POST (セッション終了); the next
 * slide change posts again and replaces it.
 */
export function useListenerFocusSync(
  config: ListenerConfig | null,
  projectId: string | null,
  enabled: boolean,
): [ListenerSyncState, (state: ListenerSyncState) => void] {
  const [state, setState] = useState<ListenerSyncState>("off");
  const url = config?.url ?? "";
  const apiKey = config?.apiKey ?? "";

  useEffect(() => {
    if (!enabled || !url || !projectId) {
      setState("off");
      return;
    }
    setState("pending");
    let cancelled = false;
    // Aborted on the next slide change: a retrying POST for this slide must not land after the next one's.
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const result = await postListenerFocus({ url, apiKey }, projectId, fetch, {
        signal: controller.signal,
      });
      if (cancelled) return;
      setState(result === "ok" ? "synced" : result);
    }, LISTENER_FOCUS_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, url, apiKey, projectId]);

  return [state, setState];
}
