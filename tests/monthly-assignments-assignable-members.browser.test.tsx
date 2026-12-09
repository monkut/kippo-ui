import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createRoot } from "react-dom/client";
import type {
  KippoProject,
  OrganizationMemberDetail,
  OrganizationsMembersRetrieveParams,
} from "~/lib/api/generated/models";
import { firstOfMonth } from "~/lib/dates";

// kiconiaworks/kippo#102: the 月別プロジェクト割当 matrix lists only assignable members
// (OrganizationMembership.is_assignable). The members endpoint filters on ?is_assignable=true;
// the mock below applies that filter the way the server does.

const auth = vi.hoisted(() => ({
  state: { user: { username: "me" } as { username: string } | null, isLoading: false },
}));
const api = vi.hoisted(() => ({
  members: [] as unknown[],
  calls: [] as unknown[],
}));

vi.mock("react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Link: ({ children }: { children: unknown }) => children,
}));
vi.mock("~/lib/auth-context", () => ({ useAuth: () => auth.state }));
vi.mock("~/lib/api/pagination", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchAllProjects: async () => [
    {
      id: "p1",
      name: "Contract100",
      confidence: 100,
      organization: "org-1",
      customer_name: "Cust",
      start_date: firstOfMonth(new Date()),
      target_date: null,
      weekly_effort_users: [],
    } as unknown as KippoProject,
  ],
  fetchAllMonthlyAssignments: async () => [],
}));
vi.mock("~/lib/api/generated/organizations/organizations", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  organizationsMembersRetrieve: async (
    _id: string,
    params?: OrganizationsMembersRetrieveParams,
  ) => {
    api.calls.push(params);
    const members = (api.members as OrganizationMemberDetail[]).filter(
      (m) => params?.is_assignable === undefined || m.is_assignable === params.is_assignable,
    );
    return { status: 200, data: { members } };
  },
}));

import { MemoryRouter } from "react-router";
import ProjectAssignmentsMonthly from "../app/routes/project-assignments";

/** Polls until `probe` is true (projects load first, then the members request). */
async function waitUntil(probe: () => boolean, timeout = 2000): Promise<void> {
  const start = Date.now();
  while (!probe() && Date.now() - start < timeout) {
    await new Promise((r) => setTimeout(r, 20));
  }
}
const member = (username: string, displayName: string, isAssignable: boolean) =>
  ({
    user_id: `u-${username}`,
    username,
    display_name: displayName,
    first_name: "",
    last_name: "",
    email: "",
    github_login: "",
    is_developer: true,
    is_project_manager: false,
    is_intern: false,
    is_assignable: isAssignable,
    slack_username: "",
    slack_user_id: "",
    slack_image_url: "",
    available_work_days: 20,
  }) as OrganizationMemberDetail;

describe("月別プロジェクト割当 assignable members", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    api.members = [
      member("alice", "Alice Assignable", true),
      member("m_tamura", "水紀 田村", false),
    ];
    api.calls = [];
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    root.unmount();
    container.remove();
  });

  test("requests assignable members only and gives no column to a non-assignable member", async () => {
    root.render(
      <MemoryRouter initialEntries={["/project-assignments"]}>
        <ProjectAssignmentsMonthly />
      </MemoryRouter>,
    );
    await waitUntil(() => (container.textContent ?? "").includes("Alice Assignable"));

    expect(api.calls).toContainEqual(expect.objectContaining({ is_assignable: true }));
    const headers = Array.from(container.querySelectorAll("thead th")).map((th) => th.textContent);
    expect(headers).toContain("Alice Assignable");
    expect(headers).not.toContain("水紀 田村");
  });
});
