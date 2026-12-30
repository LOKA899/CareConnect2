import { useEffect } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/lib/auth";
import { buildLoginRedirectUrl, getRoleHomePath } from "@/lib/navigation";
import { Loader2 } from "lucide-react";

interface ProtectedRouteProps {
  children: React.ReactNode;
  allowedRoles?: readonly string[];
}

export function ProtectedRoute({ children, allowedRoles }: ProtectedRouteProps) {
  const { isAuthenticated, isLoading, user } = useAuth();
  const [, navigate] = useLocation();

  useEffect(() => {
    if (isLoading) return;
    if (!isAuthenticated) {
      navigate(buildLoginRedirectUrl(), { replace: true });
      return;
    }
    if (allowedRoles && user && !allowedRoles.includes(user.role ?? "")) {
      navigate(getRoleHomePath(user.role), { replace: true });
    }
  }, [isLoading, isAuthenticated, user, allowedRoles, navigate]);

  if (isLoading) {
    return (
      <div className="flex h-[60vh] items-center justify-center" data-testid="protected-route-loading">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!isAuthenticated) return null;
  if (allowedRoles && user && !allowedRoles.includes(user.role ?? "")) return null;

  return <>{children}</>;
}
