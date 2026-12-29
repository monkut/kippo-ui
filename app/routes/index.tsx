import { useEffect } from "react";
import { useNavigate } from "react-router";
import { useAuth } from "~/lib/auth-context";

export function meta() {
  return [{ title: "Kippo" }];
}

export default function Index() {
  const { user, isLoading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (isLoading) return;
    navigate(user ? "/weekly-effort" : "/login", { replace: true });
  }, [user, isLoading, navigate]);

  return null;
}
