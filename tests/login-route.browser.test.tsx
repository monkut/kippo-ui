import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router";

const auth = vi.hoisted(() => ({
  user: null as { username: string } | null,
  isLoading: false,
  login: vi.fn(),
  logout: vi.fn(),
}));
const api = vi.hoisted(() => ({ organizations: [] as unknown[], organizationCalls: 0 }));

vi.mock("~/lib/auth-context", () => ({ useAuth: () => auth }));
vi.mock("~/lib/api/generated/organizations/organizations", () => ({
  organizationsList: () => {
    api.organizationCalls++;
    return Promise.resolve({ status: 200, data: { organizations: api.organizations } });
  },
}));

import { NoOrganizationNotice } from "../app/components/no-organization-notice";
import Index from "../app/routes/index";
import Login from "../app/routes/login";

let root: Root;
let container: HTMLDivElement;

async function open(path: string) {
  const router = createMemoryRouter(
    [
      { path: "/", element: <Index /> },
      { path: "/login", element: <Login /> },
      { path: "/weekly-effort", element: <p>weekly effort</p> },
    ],
    { initialEntries: [path] },
  );
  await act(async () => root.render(<RouterProvider router={router} />));
}

beforeEach(() => {
  auth.user = null;
  auth.logout.mockClear();
  Object.assign(api, { organizations: [], organizationCalls: 0 });
  // biome-ignore lint: the cookie kippo sets when it serves kippo-ui
  document.cookie = "csrftoken=token123";
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

test("the Google sign-in posts the CSRF token and the page to return to", async () => {
  await open("/login");
  const button = [...container.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("Google"),
  )!;
  const form = button.form!;
  expect(form.method).toBe("post");
  expect(new URL(form.action).pathname).toBe("/login/google-oauth2/");
  const values = Object.fromEntries(new FormData(form));
  expect(values).toEqual({ csrfmiddlewaretoken: "token123", next: "/ui/weekly-effort" });

  form.addEventListener("submit", (event) => event.preventDefault());
  await act(async () => button.click());
  expect(auth.logout).toHaveBeenCalled(); // tokens of an earlier sign-in are gone
});

test.each([
  ["invite_expired", "招待の有効期限が切れています"],
  ["deactivated", "このアカウントは無効になっています"],
  ["failed", "Google でのサインインに失敗しました"],
  ["<script>", "Google でのサインインに失敗しました"],
])("shows why the sign-in was refused: %s", async (code, message) => {
  await open(`/login?error=${encodeURIComponent(code)}`);
  expect(container.textContent).toContain(message);
});

test("the start page leads to the login page, or to the app when signed in", async () => {
  await open("/");
  expect(container.textContent).toContain("Google でサインイン");
  auth.user = { username: "me" };
  await open("/");
  expect(container.textContent).toContain("weekly effort");
});

test("a user without an organization is told what to do; others cost no request", async () => {
  await act(async () => root.render(<NoOrganizationNotice enabled={false} />));
  expect(api.organizationCalls).toBe(0);
  await act(async () => root.render(<NoOrganizationNotice enabled />));
  expect(container.textContent).toContain("まだ組織に所属していません");
  await act(async () => root.unmount());
  root = createRoot(container);
  api.organizations = [{ id: "o", name: "Org" }];
  await act(async () => root.render(<NoOrganizationNotice enabled />));
  expect(container.textContent).toBe("");
});
