import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, LayoutGrid, Lock } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";

export interface DashboardNavItem {
  id: string;
  label: string;
  value: string;
  icon: ReactNode;
  badge?: number;
  alert?: boolean;
  locked?: boolean;
  meta?: string;
}

export interface DashboardNavGroup {
  group: string;
  items: DashboardNavItem[];
}

export interface MobileDockItem {
  id: string;
  label: string;
  icon: ReactNode;
  badge?: number;
  alert?: boolean;
  active: boolean;
  onClick: () => void;
  testId?: string;
}

interface DashboardMobileNavProps {
  title: string;
  activeLabel: string;
  activeGroup?: string;
  activeIcon?: ReactNode;
  groups: DashboardNavGroup[];
  activeId: string;
  onSelect: (item: DashboardNavItem) => void;
  dockItems: MobileDockItem[];
  sheetHeaderSlot?: ReactNode;
  quickShortcuts?: { label: string; icon: ReactNode; onClick: () => void; testId?: string }[];
  testIdPrefix?: string;
}

export function DashboardMobileNav({
  title,
  activeLabel,
  activeGroup,
  activeIcon,
  groups,
  activeId,
  onSelect,
  dockItems,
  sheetHeaderSlot,
  quickShortcuts,
  testIdPrefix = "mobile-nav",
}: DashboardMobileNavProps) {
  const { t } = useTranslation();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const handlePick = (item: DashboardNavItem) => {
    setDrawerOpen(false);
    onSelect(item);
    try {
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      window.scrollTo(0, 0);
    }
  };

  return (
    <>
      {/* In-flow contextual section bar (<md only) — keeps top sticky area free on mobile */}
      <div className="md:hidden mb-3 flex items-center justify-between gap-2 rounded-2xl border border-border/70 bg-card/95 px-3 py-2 shadow-sm">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="flex items-center gap-2.5 min-w-0 flex-1 min-h-[44px] text-start touch-manipulation"
          data-testid={`${testIdPrefix}-section-trigger`}
        >
          <span className="h-9 w-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
            {activeIcon ?? <LayoutGrid className="h-4 w-4" />}
          </span>
          <span className="min-w-0 flex-1">
            {activeGroup && (
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground break-words sm:truncate">
                {activeGroup}
              </span>
            )}
            <span className="block text-sm font-semibold text-foreground break-words sm:truncate">
              {activeLabel}
            </span>
          </span>
          <span className="inline-flex items-center gap-1 rounded-lg bg-muted/70 px-2.5 py-1.5 text-xs font-medium text-foreground shrink-0">
            {t("common.sections", "Sections")}
            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
          </span>
        </button>
      </div>

      {/* Frosted Fixed Bottom Dock (<md only) */}
      <nav
        aria-label={title}
        className="md:hidden fixed inset-x-0 bottom-0 z-40 border-t border-border/80 bg-background/95 backdrop-blur-md supports-[backdrop-filter]:bg-background/85 pb-[max(0.35rem,env(safe-area-inset-bottom))] shadow-[0_-4px_20px_rgba(0,0,0,0.08)]"
        data-testid={`${testIdPrefix}-bottom-dock`}
      >
        <div className="flex items-stretch justify-around px-1 pt-1">
          {dockItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              data-testid={item.testId ?? `${testIdPrefix}-dock-${item.id}`}
              aria-current={item.active ? "page" : undefined}
              className={`relative flex-1 min-w-0 min-h-[48px] flex flex-col items-center justify-center gap-0.5 px-1 py-1 rounded-xl text-[11px] transition-colors touch-manipulation ${
                item.active
                  ? "text-primary font-semibold bg-primary/8"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <span className="relative inline-flex items-center justify-center">
                {item.icon}
                {item.alert ? (
                  <span className="absolute -top-0.5 -end-1 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-background" />
                ) : item.badge && item.badge > 0 ? (
                  <span className="absolute -top-1.5 -end-2.5 min-w-[16px] h-4 px-1 rounded-full bg-primary text-primary-foreground text-[9px] font-bold flex items-center justify-center leading-none">
                    {item.badge > 99 ? "99+" : item.badge}
                  </span>
                ) : null}
              </span>
              <span className="truncate max-w-full leading-tight">{item.label}</span>
            </button>
          ))}

          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            data-testid={`${testIdPrefix}-dock-menu`}
            aria-expanded={drawerOpen}
            className="relative flex-1 min-w-0 min-h-[48px] flex flex-col items-center justify-center gap-0.5 px-1 py-1 rounded-xl text-[11px] text-muted-foreground hover:text-foreground transition-colors touch-manipulation"
          >
            <LayoutGrid className="h-4 w-4" />
            <span className="truncate max-w-full leading-tight">{t("common.menu", "Menu")}</span>
          </button>
        </div>
      </nav>

      {/* Full Section Drawer Sheet */}
      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent
          side="bottom"
          className="md:hidden rounded-t-3xl px-4 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] max-h-[84dvh] flex flex-col gap-3"
          data-testid={`${testIdPrefix}-sheet`}
        >
          <div className="mx-auto w-10 h-1 rounded-full bg-muted-foreground/30 shrink-0" />
          <SheetHeader className="text-start pb-1">
            <SheetTitle className="text-base flex items-center gap-2">
              <LayoutGrid className="h-4 w-4 text-primary" />
              {title}
            </SheetTitle>
          </SheetHeader>

          <div className="flex-1 overflow-y-auto overscroll-contain space-y-4 pe-1">
            {sheetHeaderSlot}

            {quickShortcuts && quickShortcuts.length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                {quickShortcuts.map((sc) => (
                  <button
                    key={sc.label}
                    type="button"
                    onClick={() => {
                      setDrawerOpen(false);
                      sc.onClick();
                    }}
                    data-testid={sc.testId}
                    className="flex items-center gap-2 min-h-[44px] px-3 py-2 rounded-xl border border-border bg-muted/40 hover:bg-muted text-xs font-medium text-start touch-manipulation"
                  >
                    <span className="text-primary shrink-0">{sc.icon}</span>
                    <span className="break-words sm:truncate leading-tight">{sc.label}</span>
                  </button>
                ))}
              </div>
            )}

            {groups.map(({ group, items }) => (
              <div key={group} className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-2 pt-1">
                  {group}
                </p>
                <div className="grid grid-cols-1 gap-1">
                  {items.map((item) => {
                    const isActive = item.id === activeId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handlePick(item)}
                        data-testid={`${testIdPrefix}-sheet-item-${item.id}`}
                        className={`w-full flex items-center gap-3 min-h-[44px] px-3 py-2.5 rounded-xl text-sm transition-colors text-start touch-manipulation ${
                          item.locked
                            ? "text-muted-foreground/50 bg-muted/20"
                            : isActive
                              ? "bg-primary text-primary-foreground font-semibold shadow-sm"
                              : "bg-muted/40 hover:bg-muted text-foreground"
                        }`}
                      >
                        <span className={`shrink-0 ${isActive ? "text-primary-foreground" : item.alert ? "text-rose-500" : "text-muted-foreground"}`}>
                          {item.icon}
                        </span>
                        <span className="flex-1 break-words sm:truncate">{item.label}</span>
                        {item.locked ? (
                          <Lock className="h-3.5 w-3.5 shrink-0 opacity-60" />
                        ) : item.badge && item.badge > 0 ? (
                          <span
                            className={`shrink-0 rounded-full text-[11px] px-2 py-0.5 min-w-[22px] text-center font-semibold ${
                              isActive
                                ? "bg-white/20 text-white"
                                : item.alert
                                  ? "bg-rose-500 text-white"
                                  : "bg-background text-foreground border border-border"
                            }`}
                          >
                            {item.badge}
                          </span>
                        ) : item.alert ? (
                          <span className="h-2.5 w-2.5 rounded-full bg-rose-500 shrink-0" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
