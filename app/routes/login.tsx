import { useState, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { GoogleSignInButton } from "~/components/google-sign-in-button";
import { useAuth } from "~/lib/auth-context";

/** `?error=` codes set by kippo (accounts/middleware.py) when a Google sign-in is refused. */
const SIGN_IN_ERRORS: Record<string, string> = {
  invite_expired:
    "招待の有効期限が切れています。招待した方に、もう一度招待を送るよう依頼してください。",
  deactivated:
    "このアカウントは無効になっています。有効にするには、組織の管理者に依頼してください。",
  failed: "Google でのサインインに失敗しました。もう一度お試しください。",
};

export function meta() {
  return [{ title: "ログイン - Kippo要件管理" }];
}

export default function Login() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [searchParams] = useSearchParams();
  const signInError = searchParams.get("error");
  const [error, setError] = useState(
    signInError ? (SIGN_IN_ERRORS[signInError] ?? SIGN_IN_ERRORS.failed) : "",
  );
  const [infoMessage, setInfoMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { login, user, isLoading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (user) {
      navigate("/weekly-effort");
    }

    // Check if user was redirected due to expired credentials
    const authExpired = localStorage.getItem("authExpired");
    if (authExpired === "true") {
      setInfoMessage("認証の有効期限が切れました。再度ログインしてください。");
      localStorage.removeItem("authExpired");
    }
  }, [user, navigate]);

  // Auth check still running, or an authenticated user is about to be redirected:
  // render a loading placeholder instead of flashing the login form.
  if (isLoading || user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-sm text-gray-500">読み込み中...</div>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setIsSubmitting(true);

    try {
      await login(username, password);
      navigate("/weekly-effort");
    } catch (err) {
      console.error("Login failed:", err);
      const errorMessage =
        err instanceof Error ? err.message : "ログインに失敗しました。認証情報を確認してください。";
      setError(errorMessage);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <div className="max-w-md w-full space-y-8 p-8 bg-white rounded-lg shadow-md">
        <div>
          <h2 className="mt-6 text-center text-3xl font-extrabold text-gray-900">Kippo要件管理</h2>
          <p className="mt-2 text-center text-sm text-gray-600">アカウントにサインイン</p>
        </div>
        <GoogleSignInButton />
        <div className="flex items-center gap-3 text-xs text-gray-500">
          <span className="flex-1 border-t border-gray-200" />
          または
          <span className="flex-1 border-t border-gray-200" />
        </div>
        <form className="space-y-6" onSubmit={handleSubmit}>
          <div className="rounded-md shadow-sm space-y-4">
            <div>
              <label htmlFor="username" className="sr-only">
                ユーザー名
              </label>
              <input
                id="username"
                name="username"
                type="text"
                autoComplete="username"
                required
                className="appearance-none rounded-md relative block w-full px-3 py-2 border border-gray-300 placeholder-gray-500 text-gray-900 focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 focus:z-10 sm:text-sm"
                placeholder="ユーザー名"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={isSubmitting}
              />
            </div>
            <div>
              <label htmlFor="password" className="sr-only">
                パスワード
              </label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                className="appearance-none rounded-md relative block w-full px-3 py-2 border border-gray-300 placeholder-gray-500 text-gray-900 focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 focus:z-10 sm:text-sm"
                placeholder="パスワード"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={isSubmitting}
              />
            </div>
          </div>

          {infoMessage && (
            <div className="rounded-md bg-yellow-50 p-4">
              <div className="text-sm text-yellow-800">{infoMessage}</div>
            </div>
          )}

          {error && (
            <div className="rounded-md bg-red-50 p-4">
              <div className="text-sm text-red-800">{error}</div>
            </div>
          )}

          <div>
            <button
              type="submit"
              disabled={isSubmitting}
              className="group relative w-full flex justify-center py-2 px-4 border border-transparent text-sm font-medium rounded-md text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSubmitting ? "サインイン中..." : "サインイン"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
