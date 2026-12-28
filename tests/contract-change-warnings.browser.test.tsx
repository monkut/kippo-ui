import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// kiconiaworks/kippo#119: changing the period of a saved 月額 × 固定 contract spreads what is left of
// it, so the user confirms first. #121: effort over 契約金額 shows a warning.

const api = vi.hoisted(() => ({ contract: {} as Record<string, unknown>, patch: vi.fn() }));
vi.mock("~/lib/api/generated/projects/projects", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  projectsContractList: async () => ({ status: 200, data: { results: [api.contract] } }),
  projectsContractPartialUpdate: api.patch,
}));
vi.mock("~/components/project-form/BilledToField", () => ({ BilledToField: () => null }));

import { ContractSection } from "~/components/project-form/ContractSection";
import { useProjectContract } from "~/hooks/useProjectContract";

const monthlyFixed = {
  id: 1,
  billing_type: "monthly",
  pricing_basis: "fixed",
  total_amount: "900000",
  start_date: "2026-01-01",
  end_date: "2026-03-31",
  note: "",
};

function Harness() {
  const contract = useProjectContract({
    projectId: "p",
    enabled: true,
    onSaved: () => {},
    onDeleted: () => {},
  });
  return (
    <ContractSection
      contract={contract}
      organizationId="o"
      customerId="c"
      customerName={null}
      isClosed={false}
    />
  );
}

let root: Root;
let container: HTMLDivElement;

async function show(contract: Record<string, unknown>) {
  api.contract = contract;
  await act(async () => root.render(<Harness />));
  await act(async () => {});
}

async function type(selector: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const save = () =>
  act(async () => {
    [...container.querySelectorAll("button")].find((b) => b.textContent === "契約を保存")!.click();
  });

beforeEach(() => {
  api.patch.mockReset();
  api.patch.mockImplementation(async (_project, _id, body) => ({
    status: 200,
    data: { ...api.contract, ...body },
  }));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("changing the period", () => {
  test("saves only after a confirmation that says what happens", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await show(monthlyFixed);
    await type("#c-end", "2026-05-31");
    await save();
    expect(api.patch).not.toHaveBeenCalled();
    expect(confirm.mock.calls[0][0]).toContain("均等に振り分けられます");
    expect(confirm.mock.calls[0][0]).toContain("新しいプロジェクトを作成");

    confirm.mockReturnValue(true);
    await save();
    expect(api.patch).toHaveBeenCalledTimes(1);
    // saved: the new period is the one to compare with from now on
    await type("#c-note", "memo");
    await save();
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  test.each([
    ["another field of the contract", monthlyFixed, "#c-note", "memo"],
    ["a delivery contract", { ...monthlyFixed, billing_type: "delivery" }, "#c-end", "2026-05-31"],
    ["an effort contract", { ...monthlyFixed, pricing_basis: "effort" }, "#c-end", "2026-05-31"],
  ])("does not ask for %s", async (_name, contract, selector, value) => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await show(contract);
    await type(selector, value);
    await save();
    expect(confirm).not.toHaveBeenCalled();
    expect(api.patch).toHaveBeenCalledTimes(1);
  });
});

test("effort over the contract amount shows a warning; without the field there is none", async () => {
  await show({ ...monthlyFixed, pricing_basis: "effort", exceeded_amount: "800000" });
  expect(container.textContent).toContain("契約金額（上限）を ¥800,000 超えています");
  await act(async () => root.unmount());
  root = createRoot(container);
  await show({ ...monthlyFixed, pricing_basis: "effort" });
  expect(container.textContent).not.toContain("超えています");
});
