import { Link, useLocation } from "wouter";
import { Home, LayoutDashboard } from "lucide-react";
import { useTranslation } from "react-i18next";

/**
 * Sticky tab strip shown on both the Patient Home (/dashboard) and the
 * Patient Workspace (/patient/dashboard). Lets patients switch between the
 * two surfaces in one click without scrolling.
 */
export function PatientNavStrip() {
  const { t } = useTranslation();
  const [location] = useLocation();

  const tabs = [
    {
      label: t("patient_ui.navigation.home", "Home"),
      href: "/dashboard",
      icon: <Home className="h-4 w-4" />,
      active: location === "/dashboard",
      testId: "nav-patient-home",
    },
    {
      label: t("patient_ui.navigation.care_workspace", "My Care Workspace"),
      href: "/patient/dashboard",
      icon: <LayoutDashboard className="h-4 w-4" />,
      active: location.startsWith("/patient/dashboard") || location.startsWith("/patient/workspace") || location.startsWith("/patient/records"),
      testId: "nav-patient-workspace",
    },
  ];

  return (
    <div className="relative z-20 md:sticky md:top-16 md:z-30 bg-background/95 backdrop-blur-sm border-b border-border/60 shadow-sm">
      <div className="container mx-auto px-3 sm:px-4 max-w-5xl">
        <nav className="flex items-center gap-1 h-11 sm:h-12 overflow-x-auto no-scrollbar" role="tablist" aria-label={t("patient_ui.navigation.patient_navigation", "Member navigation")}>
          {tabs.map((tab) => (
            <Link key={tab.href} href={tab.href}>
              <button
                role="tab"
                aria-selected={tab.active}
                data-testid={tab.testId}
                className={`
                  relative flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium
                  transition-all duration-150 select-none
                  ${tab.active
                    ? "text-primary bg-primary/8"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
                  }
                `}
              >
                {tab.icon}
                {tab.label}
                {tab.active && (
                  <span className="absolute bottom-0 left-2 right-2 h-0.5 rounded-full bg-primary" />
                )}
              </button>
            </Link>
          ))}
        </nav>
      </div>
    </div>
  );
}
