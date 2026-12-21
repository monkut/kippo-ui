import { afterEach, expect, test, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryRouter, RouterProvider, useParams, useRouteError } from "react-router";
import { clientLoader } from "../app/routes/project-params-guard";

// Real router: a %2F-encoded link decodes to "../" in params; the guard answers 404 and the child
// (which would call projectsRetrieve(id)) never mounts.

const fetchProject = vi.fn();

function ProjectChild() {
  const { id } = useParams();
  fetchProject(id);
  return <div>project {id}</div>;
}

function NotFound() {
  const error = useRouteError() as Response;
  return <div>status {error.status}</div>;
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  root?.unmount();
  host?.remove();
  fetchProject.mockReset();
});

async function waitFor<T>(probe: () => T | null | undefined, timeout = 4000): Promise<T | null> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = probe();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 25));
  }
  return null;
}

/** Mount the guard over a `projects/:id` child at `url`; resolve with the rendered text. */
async function render(url: string): Promise<string> {
  const router = createMemoryRouter(
    [
      {
        loader: clientLoader,
        errorElement: <NotFound />,
        children: [{ path: "projects/:id", element: <ProjectChild /> }],
      },
    ],
    { initialEntries: [url] },
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(<RouterProvider router={router} />);
  return (await waitFor(() => host?.textContent)) ?? "";
}

test("an encoded traversal :id renders 404 and never reaches the project fetch", async () => {
  const text = await render("/projects/..%2F..%2Fapi%2Fcustomers%2F5%2F%23");
  expect(text).toContain("status 404");
  expect(fetchProject).not.toHaveBeenCalled();
});

test("a project UUID renders the child route", async () => {
  const id = "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b";
  const text = await render(`/projects/${id}`);
  expect(text).toContain(`project ${id}`);
  expect(fetchProject).toHaveBeenCalledWith(id);
});
