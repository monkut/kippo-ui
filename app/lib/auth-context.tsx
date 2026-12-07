import { createContext, useContext, useState, useEffect, type ReactNode } from "react";
import { getRefreshedToken } from "./api/custom-fetch";
import { authMeRetrieve, tokenCreate, tokenFromSessionRetrieve } from "./api/generated/auth/auth";
import type { TokenObtainPairRequest } from "./api/generated/models";
import { setDisplayTimeZone } from "./dates";

interface User {
  username: string;
  token?: string;
  isSessionAuth?: boolean;
}

interface AuthContextType {
  user: User | null;
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
  isLoading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/** The signed-in user's `effective_timezone_name`, or undefined when the profile cannot be read. */
async function fetchProfileTimeZone(): Promise<string | undefined> {
  try {
    const response = await authMeRetrieve();
    return response.status === 200 ? response.data.effective_timezone_name : undefined;
  } catch {
    return undefined;
  }
}

// Refresh slightly before the exp claim so the token does not expire on the way to the server.
const TOKEN_EXPIRY_MARGIN_MS = 30_000;

/** The JWT `exp` claim (seconds since the epoch), or null when the token is not a readable JWT. */
function readTokenExpiry(token: string): number | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof claims.exp === "number" ? claims.exp : null;
  } catch {
    return null;
  }
}

/** True when the access token's exp claim has passed (or is about to). Unreadable tokens count as not expired. */
export function isAccessTokenExpired(token: string, nowMs: number = Date.now()): boolean {
  const exp = readTokenExpiry(token);
  return exp !== null && exp * 1000 <= nowMs + TOKEN_EXPIRY_MARGIN_MS;
}

/**
 * The username stored with an unexpired access token, else null. A page can start loading its
 * data with it while auth/me is still answering (kippo#98); auth/me returns that same user,
 * because JWT authentication runs before session authentication.
 */
export function readStoredUsername(): string | null {
  if (typeof window === "undefined") return null;
  const token = localStorage.getItem("authToken");
  const username = localStorage.getItem("username");
  if (!token || !username || isAccessTokenExpired(token)) return null;
  return username;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const checkAuth = async () => {
      // An expired access token makes auth/me answer 401 and costs two more round trips
      // (refresh, auth/me again) before any page data loads: refresh it up front (kippo#88).
      let storedToken = localStorage.getItem("authToken");
      let refreshTried = false;
      if (storedToken && isAccessTokenExpired(storedToken)) {
        refreshTried = true;
        storedToken = (await getRefreshedToken()) ?? storedToken;
      }

      try {
        // JWT authentication runs before session authentication, so a 200 with a stored token means
        // the token itself is valid; without one, the Django admin session cookie authenticates.
        const response = await authMeRetrieve();

        if (response.status === 200 && response.data.username) {
          const username = response.data.username;
          // Dates are displayed in the profile timezone (lib/dates); set before the user is published.
          setDisplayTimeZone(response.data.effective_timezone_name);

          // The stored JWT already works: skip the session → JWT exchange (403 for a JWT-only user).
          if (storedToken) {
            localStorage.setItem("username", username);
            setUser({ username, token: storedToken });
            setIsLoading(false);
            return;
          }

          // Session-only (Django admin login): get JWT tokens for API calls (avoids CSRF issues)
          try {
            const tokenResponse = await tokenFromSessionRetrieve();

            if (
              tokenResponse.status === 200 &&
              tokenResponse.data.access &&
              tokenResponse.data.refresh
            ) {
              localStorage.setItem("authToken", tokenResponse.data.access);
              localStorage.setItem("refreshToken", tokenResponse.data.refresh);
              localStorage.setItem("username", username);

              setUser({
                username,
                token: tokenResponse.data.access,
                isSessionAuth: true,
              });
              setIsLoading(false);
              return;
            }
          } catch {
            // Token fetch failed: session-only auth below
          }

          // No JWT tokens available - session-only auth (limited functionality)
          setUser({
            username,
            isSessionAuth: true,
          });
          setIsLoading(false);
          return;
        }
      } catch {
        // Session auth failed, try JWT
      }

      // Fall back to JWT token from localStorage
      const token = localStorage.getItem("authToken");
      const username = localStorage.getItem("username");
      if (token && username) {
        // auth/me answered 401 (it is not retried, see custom-fetch bootstrap paths) for a token the
        // expiry check above did not catch. Refresh it, unless that already failed, and read the
        // profile timezone before the user is published, otherwise dates stay in JST for the session.
        const refreshedToken = refreshTried ? null : await getRefreshedToken();
        if (refreshedToken) {
          setDisplayTimeZone(await fetchProfileTimeZone());
        }
        setUser({ username, token: refreshedToken ?? token });
      }
      setIsLoading(false);
    };

    checkAuth();
  }, []);

  const login = async (username: string, password: string) => {
    try {
      const request: TokenObtainPairRequest = { username, password };
      const response = await tokenCreate(request);

      // Check if response was successful
      if (response.status !== 200) {
        throw new Error("ログインに失敗しました");
      }

      const token = response.data.access;
      const refreshToken = response.data.refresh;
      localStorage.setItem("authToken", token);
      localStorage.setItem("username", username);
      if (refreshToken) {
        localStorage.setItem("refreshToken", refreshToken);
      }

      // A password login never went through checkAuth: read the profile timezone now.
      setDisplayTimeZone(await fetchProfileTimeZone());
      setUser({ username, token });
    } catch (error) {
      console.error("Login error:", error);
      throw new Error("ログインに失敗しました");
    }
  };

  const logout = () => {
    localStorage.removeItem("authToken");
    localStorage.removeItem("refreshToken");
    localStorage.removeItem("username");
    setDisplayTimeZone(undefined);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, login, logout, isLoading }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
