import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { TechnicalRequirementInlineForm } from "~/components/project-detail/forms/TechnicalRequirementForms";
import { useCustomerMutations } from "~/hooks/useCustomerMutations";
import { useWeekEntries } from "~/hooks/useWeekEntries";
import type { KippoCustomerRequest } from "~/lib/api/generated/models";

// customFetch resolves on 4xx. Each of these saves treated a rejection as success and dropped what
// the user typed (monkut/kippo-ui: code review of 2026-12-27).

type Call = { method: string; path: string; body: Record<string, unknown> | undefined };
type Answer = { status: number; body?: unknown };

let calls: Call[] = [];
let answer: (call: Call) => Answer | undefined;
let root: Root;
let container: HTMLDivElement;

const posts = (part: string) => calls.filter((c) => c.method === "POST" && c.path.includes(part));
const flush = (ms = 20) => act(async () => new Promise((r) => setTimeout(r, ms)));

beforeEach(() => {
  calls = [];
  answer = () => undefined;
  localStorage.setItem("authToken", "token");
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const call = {
      method: init.method ?? "GET",
      path: url,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const { status, body } = answer(call) ?? { status: 200, body: { count: 0, results: [] } };
    return new Response(status === 204 ? null : JSON.stringify(body ?? {}), {
      status,
      headers: { "content-type": "application/json" },
    });
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("weekly effort", () => {
  const week = "2026-12-14";
  const refreshMonth = () => {};
  let hook: ReturnType<typeof useWeekEntries>;

  function Harness() {
    hook = useWeekEntries("me", week, refreshMonth);
    return null;
  }

  const entry = (id: number, projectId: string, hours: number) => ({
    id,
    projectId,
    projectName: projectId.toUpperCase(),
    hours,
    filterType: "project" as const,
  });

  beforeEach(async () => {
    await act(async () => root.render(<Harness />));
    await flush();
    calls = [];
  });

  test("a rejected week is reported and not counted as saved", async () => {
    answer = (c) =>
      c.method === "POST"
        ? { status: 400, body: { week_start: ["この週は締め切られています"] } }
        : undefined;
    let ok: boolean | undefined;
    await act(async () => {
      ok = await hook.createEntries([entry(1, "a", 32)], week);
    });
    expect(ok).toBe(false);
    expect(hook.error).toContain("この週は締め切られています");
  });

  test("only the rejected row stays in the form, and only it is sent again", async () => {
    let rejectB = true;
    answer = (c) => {
      if (c.method !== "POST") return undefined;
      return c.body?.project === "b" && rejectB
        ? { status: 400, body: { detail: "rejected" } }
        : { status: 201, body: {} };
    };
    let ok: boolean | undefined;
    await act(async () => {
      ok = await hook.createEntries([entry(1, "a", 8), entry(2, "b", 16)], week);
    });
    expect(ok).toBe(false);
    expect(hook.error).toBe("B: rejected");
    expect(hook.templateEntries.map((e) => [e.projectId, e.hours])).toEqual([["b", 16]]);

    rejectB = false;
    await act(async () => {
      ok = await hook.createEntries(hook.templateEntries, week);
    });
    expect(ok).toBe(true);
    expect(posts("weeklyeffort").map((c) => c.body?.project)).toEqual(["a", "b", "b"]);
  });

  test("a rejected change of hours is reported", async () => {
    answer = (c) =>
      c.method === "PATCH" ? { status: 400, body: { detail: "closed" } } : undefined;
    let ok: boolean | undefined;
    await act(async () => {
      ok = await hook.updateEntryHours(7, 40, week);
    });
    expect(ok).toBe(false);
    expect(hook.error).toBe("closed");
  });

  test("a deletion that is not allowed is reported and the user stays signed in", async () => {
    answer = (c) =>
      c.method === "DELETE" ? { status: 403, body: { detail: "権限がありません" } } : undefined;
    let ok: boolean | undefined;
    await act(async () => {
      ok = await hook.deleteEntry(7, week);
    });
    expect(ok).toBe(false);
    expect(hook.error).toBe("権限がありません");
    expect(localStorage.getItem("authToken")).toBe("token");
    expect(localStorage.getItem("authExpired")).toBeNull();
    expect(posts("token/refresh")).toEqual([]);
  });
});

test("a rejected customer is reported and not counted as saved", async () => {
  answer = (c) => (c.method === "POST" ? { status: 400, body: { name: ["exists"] } } : undefined);
  const refresh = vi.fn(async () => {});
  const setError = vi.fn();
  let hook!: ReturnType<typeof useCustomerMutations>;
  function Harness() {
    hook = useCustomerMutations(refresh, setError);
    return null;
  }
  await act(async () => root.render(<Harness />));
  let ok: boolean | undefined;
  await act(async () => {
    ok = await hook.createCustomer({ name: "ACME" } as KippoCustomerRequest);
  });
  expect(ok).toBe(false);
  expect(setError).toHaveBeenLastCalledWith("name: exists");
  expect(refresh).not.toHaveBeenCalled();
});

test("a rejected estimate keeps the form open, and a retry does not create the requirement twice", async () => {
  let rejectEstimate = true;
  answer = (c) => {
    if (c.path.includes("/estimates/")) {
      return rejectEstimate
        ? { status: 400, body: { days: ["max 30"] } }
        : { status: 201, body: {} };
    }
    if (c.method === "POST") return { status: 201, body: { id: 55 } };
    return c.method === "PATCH" ? { status: 200, body: { id: 55 } } : undefined;
  };
  const onCreated = vi.fn();
  await act(async () =>
    root.render(
      <TechnicalRequirementInlineForm
        projectId="p"
        categories={[{ id: 3, name: "c" } as never]}
        businessRequirementId={9}
        onCancel={() => {}}
        onCreated={onCreated}
      />,
    ),
  );
  const type = async (selector: string, value: string) => {
    const input = container.querySelector<HTMLInputElement>(selector)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const submit = async () => {
    await act(async () => container.querySelector("form")!.requestSubmit());
    await flush();
  };
  await type('input[id^="tech-req-title"]', "API");
  await type('input[id^="tech-req-days"], input[id^="tech-req-estimate"]', "20");
  await submit();
  expect(onCreated).not.toHaveBeenCalled();
  expect(container.textContent).toContain("max 30");

  rejectEstimate = false;
  await submit();
  expect(onCreated).toHaveBeenCalledTimes(1);
  expect(
    posts("technical-requirements/").filter((c) => !c.path.includes("estimates")),
  ).toHaveLength(1);
});
