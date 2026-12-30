import { createContext, useContext, useState, useEffect, useCallback } from "react";
import type { User } from "@shared/schema";
import { apiRequest, queryClient } from "./queryClient";
import {
  changeAppLanguage,
  detectBrowserLanguage,
  getActiveLanguage,
  getPersistedLanguage,
  normalizeLanguage,
} from "./i18n";
import { setUserTimezone } from "./datetime";
import { localizeErrorMessage } from "@shared/error-localization";
import { clearTrackedNavigationHistory } from "./navigation";

function applyUserPreferences(user: Pick<User, "languagePreference" | "preferredCurrency" | "timezone"> | null) {
  if (!user) {
    setUserTimezone(null);
    return;
  }
  // Prefer an explicit manual browser choice; otherwise use a non-default
  // saved profile language (hu/fa), or fall back to browser auto-detection.
  // Do not persist hydration as a manual override so browser-language changes
  // continue to apply for users who never explicitly switched languages.
  const manualLanguage = getPersistedLanguage();
  const profileLanguage = user.languagePreference ? normalizeLanguage(user.languagePreference) : null;
  const preferredLanguage =
    manualLanguage ??
    (profileLanguage === "hu" || profileLanguage === "fa" ? profileLanguage : detectBrowserLanguage());
  void changeAppLanguage(preferredLanguage, { persist: false });
  if (typeof window !== "undefined") {
    try {
      if (user.preferredCurrency) {
        window.localStorage.setItem("preferredCurrency", user.preferredCurrency);
      } else {
        window.localStorage.removeItem("preferredCurrency");
      }
      window.dispatchEvent(new CustomEvent("goldenlife:currency-change"));
    } catch {}
  }
  setUserTimezone(user.timezone ?? null);
}

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<
    | {
        mfaRequired: true;
        mfaToken: string;
        mfaMethods?: Array<"totp" | "email">;
        mfaSetupRequired?: boolean;
      }
    | {
        mfaRequired?: false;
        user: User;
      }
    | void
  >;
  register: (data: RegisterData) => Promise<User>;
  verifyEmail: (userId: string, otp: string) => Promise<void>;
  resendOtp: (userId: string) => Promise<void>;
  logout: () => Promise<void>;
  isAuthenticated: boolean;
  refreshUser: () => Promise<User | null>;
}

interface RegisterData {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  phone?: string;
  role?: "patient" | "provider";
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const checkAuth = useCallback(async (attempt = 0): Promise<User | null> => {
    try {
      const response = await fetch("/api/auth/me", {
        credentials: "include",
      });
      if (response.ok) {
        const data = await response.json();
        setUser(data.user);
        applyUserPreferences(data.user);
        return data.user ?? null;
      } else {
        setUser(null);
        return null;
      }
    } catch (error) {
      // Retry once on transient network errors (e.g. brief dev server restart).
      if (error instanceof TypeError && attempt < 1) {
        await new Promise((resolve) => setTimeout(resolve, 800));
        return checkAuth(attempt + 1);
      }
      if (error instanceof TypeError) {
        console.warn("Auth check temporarily unreachable:", error.message);
      }
      setUser(null);
      return null;
    } finally {
      setIsLoading(false);
    }
  }, []);

  const refreshUser = useCallback(async () => {
    return checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  const login = async (email: string, password: string): Promise<
    | {
        mfaRequired: true;
        mfaToken: string;
        mfaMethods?: Array<"totp" | "email">;
        mfaSetupRequired?: boolean;
      }
    | {
        mfaRequired?: false;
        user: User;
      }
    | void
  > => {
    const activeLang = getActiveLanguage();
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-App-Language": activeLang,
        "Accept-Language": activeLang,
      },
      body: JSON.stringify({ email, password }),
      credentials: "include",
    });
    const data = await response.json().catch(() => ({} as any));
    if (!response.ok) {
      const rawMsg = data?.message || data?.error || "Login failed";
      const err = new Error(localizeErrorMessage(rawMsg, activeLang)) as Error & {
        code?: string;
        status?: string;
        reason?: string | null;
        details?: any;
      };
      err.code = data?.code;
      err.status = data?.status;
      err.reason = data?.reason ? localizeErrorMessage(data.reason, activeLang) : data?.reason;
      err.details = data;
      throw err;
    }
    // MFA challenge or forced Google Authenticator enrollment
    if (data.mfa_required) {
      return {
        mfaRequired: true,
        mfaToken: data.mfa_token as string,
        mfaMethods: Array.isArray(data.mfa_methods) ? data.mfa_methods : ["totp"],
        mfaSetupRequired: Boolean(data.mfa_setup_required),
      };
    }
    queryClient.clear();
    setUser(data.user);
    applyUserPreferences(data.user);
    return { mfaRequired: false, user: data.user };
  };

  const register = async (data: RegisterData) => {
    const activeLang = getActiveLanguage();
    const response = await apiRequest("POST", "/api/auth/register", data);
    const result = await response.json();
    if (!response.ok) {
      throw new Error(localizeErrorMessage(result.message || "Registration failed", activeLang));
    }
    // Return full result so callers can detect verification_required (Case B)
    // or read the new user from result.user (Case new registration).
    return result;
  };

  const verifyEmail = async (userId: string, otp: string) => {
    const activeLang = getActiveLanguage();
    const response = await apiRequest("POST", "/api/auth/verify-email", { userId, otp });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(localizeErrorMessage(data.message || "Verification failed", activeLang));
    }
  };

  const resendOtp = async (userId: string) => {
    const activeLang = getActiveLanguage();
    const response = await apiRequest("POST", "/api/auth/resend-email-otp", { userId });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(localizeErrorMessage(data.message || "Failed to resend OTP", activeLang));
    }
  };

  const logout = async () => {
    await apiRequest("POST", "/api/auth/logout", {});
    queryClient.clear();
    clearTrackedNavigationHistory();
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        login,
        register,
        verifyEmail,
        resendOtp,
        logout,
        isAuthenticated: !!user,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
