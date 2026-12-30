import {
  Activity,
  Apple,
  Brain,
  HeartHandshake,
  Leaf,
  Smile,
  Stethoscope,
  Tag,
  type LucideIcon,
} from "lucide-react";

export type CategorySurfaceTheme = {
  iconBg: string;
  activeBorder: string;
  subtleBg: string;
  accentText: string;
};

export const DEFAULT_CATEGORY_SURFACE: CategorySurfaceTheme = {
  iconBg: "bg-primary/10 text-primary",
  activeBorder: "border-primary ring-1 ring-primary/20 bg-primary/[0.04]",
  subtleBg: "from-primary/10 via-transparent to-transparent",
  accentText: "text-primary",
};

export const CATEGORY_ICON: Record<string, LucideIcon> = {
  physician: Stethoscope,
  mental_health: Brain,
  nutrition: Apple,
  rehabilitation: Activity,
  dental: Smile,
  alternative_medicine: Leaf,
  nursing: HeartHandshake,
};

export const CATEGORY_SURFACE: Record<string, CategorySurfaceTheme> = {
  physician: {
    iconBg: "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
    activeBorder: "border-sky-500 ring-1 ring-sky-500/20 bg-sky-50/60 dark:bg-sky-950/30",
    subtleBg: "from-sky-500/10 via-transparent to-transparent",
    accentText: "text-sky-700 dark:text-sky-300",
  },
  mental_health: {
    iconBg: "bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300",
    activeBorder: "border-violet-500 ring-1 ring-violet-500/20 bg-violet-50/60 dark:bg-violet-950/30",
    subtleBg: "from-violet-500/10 via-transparent to-transparent",
    accentText: "text-violet-700 dark:text-violet-300",
  },
  nutrition: {
    iconBg: "bg-lime-100 text-lime-700 dark:bg-lime-950/60 dark:text-lime-300",
    activeBorder: "border-lime-600 ring-1 ring-lime-600/20 bg-lime-50/60 dark:bg-lime-950/30",
    subtleBg: "from-lime-500/10 via-transparent to-transparent",
    accentText: "text-lime-700 dark:text-lime-300",
  },
  rehabilitation: {
    iconBg: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
    activeBorder: "border-emerald-500 ring-1 ring-emerald-500/20 bg-emerald-50/60 dark:bg-emerald-950/30",
    subtleBg: "from-emerald-500/10 via-transparent to-transparent",
    accentText: "text-emerald-700 dark:text-emerald-300",
  },
  dental: {
    iconBg: "bg-cyan-100 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-300",
    activeBorder: "border-cyan-500 ring-1 ring-cyan-500/20 bg-cyan-50/60 dark:bg-cyan-950/30",
    subtleBg: "from-cyan-500/10 via-transparent to-transparent",
    accentText: "text-cyan-700 dark:text-cyan-300",
  },
  alternative_medicine: {
    iconBg: "bg-teal-100 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300",
    activeBorder: "border-teal-500 ring-1 ring-teal-500/20 bg-teal-50/60 dark:bg-teal-950/30",
    subtleBg: "from-teal-500/10 via-transparent to-transparent",
    accentText: "text-teal-700 dark:text-teal-300",
  },
  nursing: {
    iconBg: "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300",
    activeBorder: "border-rose-500 ring-1 ring-rose-500/20 bg-rose-50/60 dark:bg-rose-950/30",
    subtleBg: "from-rose-500/10 via-transparent to-transparent",
    accentText: "text-rose-700 dark:text-rose-300",
  },
};

export function resolveCategorySlug(value?: string | null): string {
  if (!value) return "";
  const lower = value.trim().toLowerCase();
  if (CATEGORY_SURFACE[lower]) return lower;
  if (lower.includes("doctor") || lower.includes("physician") || lower.includes("medical")) return "physician";
  if (lower.includes("mental") || lower.includes("psych") || lower.includes("behavior")) return "mental_health";
  if (lower.includes("nutrition") || lower.includes("diet")) return "nutrition";
  if (lower.includes("rehab") || lower.includes("physical therapy") || lower.includes("physio")) return "rehabilitation";
  if (lower.includes("dental") || lower.includes("dentist")) return "dental";
  if (lower.includes("alternative") || lower.includes("holistic") || lower.includes("integrative")) return "alternative_medicine";
  if (lower.includes("nursing") || lower.includes("maternal") || lower.includes("allied")) return "nursing";
  return "";
}

export function getCategoryIcon(slugOrName?: string | null): LucideIcon {
  const slug = resolveCategorySlug(slugOrName);
  return CATEGORY_ICON[slug] || Tag;
}

export function getCategorySurface(slugOrName?: string | null): CategorySurfaceTheme {
  const slug = resolveCategorySlug(slugOrName);
  return CATEGORY_SURFACE[slug] || DEFAULT_CATEGORY_SURFACE;
}
