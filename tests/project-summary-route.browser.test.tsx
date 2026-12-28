import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router";

// monkut/kippo-ui#198: the estimate adds up every requirement of the project, not only the API's first page.

const api = vi.hoisted(() => ({ count: 0, pageSizeCap: 50, failingPage: 0 }));

vi.mock("~/hooks/useAuthGate", () => {
  const gate = { user: { username: "me" }, authLoading: false };
  return { useAuthGate: () => gate };
});
vi.mock("~/components/layout", () => ({
  Layout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("~/lib/api/generated/projects/projects", async (original) => ({
  ...(await original<object>()),
  projectsRetrieve: () =>
    Promise.resolve({
      status: 200,
      data: { id: "p", name: "P", assignment_rates: [{ role: "developer", rate_per_day: 1000 }] },
    }),
}));

type PageParams = { page?: number; page_size?: number };

vi.mock("~/lib/api/generated/requirements/requirements", async (original) => {
  const paged = (items: unknown[], { page = 1, page_size = 50 }: PageParams) => {
    if (page === api.failingPage) return Promise.resolve({ status: 500, data: {} });
    const size = Math.min(page_size, api.pageSizeCap);
    const results = items.slice((page - 1) * size, page * size);
    return Promise.resolve({ status: 200, data: { count: items.length, results } });
  };
  return {
    ...(await original<object>()),
    requirementsTechnicalRequirementsList: (params: PageParams) =>
      paged(
        Array.from({ length: api.count }, (_, i) => ({
          id: i + 1,
          title: `R${i + 1}`,
          category: 1,
          include_in_estimate: true,
          business_requirements: [],
          estimate: { days: 1, confidence_adjusted_days: 2 },
        })),
        params,
      ),
    requirementsTechnicalRequirementCategoriesList: () => paged([{ id: 1, name: "C" }], {}),
    requirementsBusinessRequirementsList: () => paged([], {}),
    requirementsProblemDefinitionsList: () => paged([], {}),
  };
});

import ProjectSummary from "../app/routes/projects.$id.summary";

let root: Root;
let container: HTMLDivElement;

async function show() {
  const router = createMemoryRouter(
    [{ path: "/projects/:id/summary", element: <ProjectSummary /> }],
    { initialEntries: ["/projects/p/summary"] },
  );
  await act(async () => root.render(<RouterProvider router={router} />));
  await act(async () => new Promise((r) => setTimeout(r, 50)));
}

beforeEach(() => {
  Object.assign(api, { count: 0, pageSizeCap: 50, failingPage: 0 });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

test("adds up the requirements of every page", async () => {
  api.count = 120;
  await show();
  expect(container.textContent).toContain("技術要件数120");
  expect(container.textContent).toContain("240.0");
});

test("shows an error instead of a total that is too low when a page fails", async () => {
  api.count = 120;
  api.failingPage = 2;
  await show();
  expect(container.textContent).toContain("プロジェクトサマリーの読み込みに失敗しました");
  expect(container.textContent).not.toContain("見積日数合計");
});
