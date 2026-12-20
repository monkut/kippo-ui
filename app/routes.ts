import { type RouteConfig, index, layout, route } from "@react-router/dev/routes";

export default [
  index("routes/index.tsx"),
  route("login", "routes/login.tsx"),
  route("customers", "routes/customers.tsx"),
  route("projects", "routes/projects.tsx"),
  // Rejects a malformed :id / :reqId before any child route fetches with it.
  layout("routes/project-params-guard.ts", [
    route("projects/:id", "routes/projects.$id.tsx"),
    route("projects/:id/edit", "routes/projects.$id.edit.tsx"),
    route("projects/:id/summary", "routes/projects.$id.summary.tsx"),
    route("projects/:id/assignments", "routes/projects.$id.assignments.tsx"),
    route("projects/:id/requirements/:reqId", "routes/projects.$id.requirements.$reqId.tsx"),
  ]),
  route("project-assignments", "routes/project-assignments.tsx"),
  route("my-assignments", "routes/my-assignments.tsx"),
  route("project-status", "routes/project-status.tsx"),
  route("weekly-effort", "routes/weekly-effort.tsx"),
  route("weekly-effort/yearly", "routes/weekly-effort.yearly.tsx"),
  route("billing", "routes/billing.tsx"),
] satisfies RouteConfig;
