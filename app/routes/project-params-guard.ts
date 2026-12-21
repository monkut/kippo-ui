import type { Params } from "react-router";

// Pathless layout over every /projects/:id/* route (routes.ts). A route param reaches generated
// API paths unencoded (`/api/projects/${id}/`), and React Router decodes %2F to "/" in params, so a
// crafted link could steer the victim's authenticated calls to another endpoint. Reject any :id
// that is not a project UUID, or :reqId that is not a requirement number, before a child mounts.

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUIREMENT_ID_PATTERN = /^\d+$/;

export function hasValidProjectParams(params: Params): boolean {
  if (!params.id || !UUID_PATTERN.test(params.id)) return false;
  return params.reqId === undefined || REQUIREMENT_ID_PATTERN.test(params.reqId);
}

export function clientLoader({ params }: { params: Params }) {
  if (!hasValidProjectParams(params)) {
    throw new Response("Not Found", { status: 404, statusText: "Not Found" });
  }
  return null;
}
