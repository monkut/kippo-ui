import { useState } from "react";
import { useAuth } from "~/lib/auth-context";

const urlPrefix = import.meta.env.VITE_URL_PREFIX || "";
const kippoUrl = `${(import.meta.env.VITE_BASE_URL || "").replace(/\/$/, "")}${urlPrefix}`;

function readCsrfToken(): string {
  return document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/)?.[1] ?? "";
}

/**
 * Starts the Google sign-in of kippo. It is a form because kippo accepts only a POST, with the CSRF
 * token from the cookie that kippo sets when it serves kippo-ui. Afterwards the browser has a kippo
 * session, which auth-context exchanges for tokens.
 */
export function GoogleSignInButton() {
  const [csrfToken] = useState(readCsrfToken);
  const { logout } = useAuth();
  return (
    // Tokens left from an earlier sign-in would win over the new session.
    <form action={`${kippoUrl}/login/google-oauth2/`} method="post" onSubmit={logout}>
      <input type="hidden" name="csrfmiddlewaretoken" value={csrfToken} />
      <input type="hidden" name="next" value={`${urlPrefix}/ui/weekly-effort`} />
      <button
        type="submit"
        className="w-full flex justify-center py-2 px-4 border border-gray-300 text-sm font-medium rounded-md text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500"
      >
        Google でサインイン
      </button>
    </form>
  );
}
