import { useState } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Search, MapPin } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

interface SearchBarProps {
  className?: string;
  variant?: "hero" | "compact";
}

interface CategoryRow {
  id: string;
  slug: string;
  name: string;
  isActive?: boolean;
}

export function SearchBar({ className = "", variant = "hero" }: SearchBarProps) {
  const { t } = useTranslation();
  const [, navigate] = useLocation();
  const [q, setQ] = useState("");
  const [location, setLocation] = useState("");
  const [serviceType, setServiceType] = useState<string>("");

  const { data: categories } = useQuery<CategoryRow[]>({
    queryKey: ["/api/categories"],
  });

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    if (location.trim()) params.set("location", location.trim());
    if (serviceType && serviceType !== "all") params.set("type", serviceType);
    navigate(`/providers?${params.toString()}`);
  };

  const renderCategoryItems = () => {
    const list = (categories ?? []).filter((c) => c.isActive !== false);
    if (list.length === 0) {
      return (
        <>
          <SelectItem value="physician">{t("common.physicians", "Medical Doctors")}</SelectItem>
          <SelectItem value="mental_health">{t("common.mental_health_pros", "Mental Health")}</SelectItem>
          <SelectItem value="nutrition">{t("common.nutrition_pros", "Nutrition & Dietetics")}</SelectItem>
          <SelectItem value="rehabilitation">{t("common.rehabilitation_pros", "Physical Therapy & Rehab")}</SelectItem>
          <SelectItem value="dental">{t("common.dental_pros", "Dental Care")}</SelectItem>
          <SelectItem value="alternative_medicine">{t("common.alternative_medicine_pros", "Alternative & Holistic")}</SelectItem>
          <SelectItem value="nursing">{t("common.nursing_pros", "Maternal, Nursing & Allied")}</SelectItem>
        </>
      );
    }
    return list.map((c) => (
      <SelectItem key={c.id} value={c.slug} data-testid={`searchbar-cat-${c.slug}`}>
        {c.name}
      </SelectItem>
    ));
  };

  if (variant === "compact") {
    return (
      <form
        onSubmit={handleSearch}
        className={cn(
          "flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2 p-2 rounded-2xl bg-card border border-border shadow-sm focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15 transition-all",
          className
        )}
      >
        <div className="relative flex-1 min-w-[160px]">
          <Search className="absolute start-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
          <Input
            placeholder={t("common.search") + "…"}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="ps-9 border-0 bg-transparent shadow-none focus-visible:ring-0 h-10"
            data-testid="input-search-compact"
          />
        </div>
        <div className="hidden sm:block h-6 w-px bg-border/80" aria-hidden="true" />
        <div className="relative flex-1 min-w-[150px]">
          <MapPin className="absolute start-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
          <Input
            placeholder={t("common.city_area_placeholder")}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            className="ps-9 border-0 bg-transparent shadow-none focus-visible:ring-0 h-10"
            data-testid="input-location-compact"
          />
        </div>
        <div className="hidden sm:block h-6 w-px bg-border/80" aria-hidden="true" />
        <Select value={serviceType} onValueChange={setServiceType}>
          <SelectTrigger
            className="sm:w-[175px] border-0 bg-transparent shadow-none focus:ring-0 h-10"
            data-testid="select-service-type-compact"
          >
            <SelectValue placeholder={t("common.service_type")} />
          </SelectTrigger>
          <SelectContent className="rounded-xl">
            <SelectItem value="all">{t("common.all_services")}</SelectItem>
            {renderCategoryItems()}
          </SelectContent>
        </Select>
        <Button
          type="submit"
          size="default"
          className="rounded-xl px-4 min-h-[40px] whitespace-nowrap shrink-0"
          data-testid="button-search-compact"
        >
          <Search className="h-4 w-4 me-1.5" />
          {t("common.search")}
        </Button>
      </form>
    );
  }

  return (
    <form onSubmit={handleSearch} className={cn("w-full", className)}>
      <div className="flex flex-col md:flex-row items-stretch md:items-center gap-2 p-2.5 rounded-2xl bg-card border border-border shadow-sm focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15 transition-all">
        <div className="relative flex-1">
          <Search className="absolute start-3.5 top-1/2 -translate-y-1/2 h-4.5 w-4.5 text-muted-foreground pointer-events-none" />
          <Input
            placeholder={t("common.search") + " — name, specialty, condition…"}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="ps-10 h-12 text-sm sm:text-base border-0 bg-transparent shadow-none focus-visible:ring-0"
            data-testid="input-search-hero"
          />
        </div>
        <div className="hidden md:block h-7 w-px bg-border/80" aria-hidden="true" />
        <div className="relative flex-1">
          <MapPin className="absolute start-3.5 top-1/2 -translate-y-1/2 h-4.5 w-4.5 text-muted-foreground pointer-events-none" />
          <Input
            placeholder={t("common.city_area_placeholder")}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            className="ps-10 h-12 text-sm sm:text-base border-0 bg-transparent shadow-none focus-visible:ring-0"
            data-testid="input-location"
          />
        </div>
        <div className="hidden md:block h-7 w-px bg-border/80" aria-hidden="true" />
        <Select value={serviceType} onValueChange={setServiceType}>
          <SelectTrigger
            className="h-12 md:w-[205px] border-0 bg-transparent shadow-none focus:ring-0 text-sm"
            data-testid="select-service-type"
          >
            <SelectValue placeholder={t("common.service_type")} />
          </SelectTrigger>
          <SelectContent className="rounded-xl">
            <SelectItem value="all" className="rounded-lg">{t("common.all_services")}</SelectItem>
            {renderCategoryItems()}
          </SelectContent>
        </Select>
        <Button
          type="submit"
          size="lg"
          className="h-12 px-6 rounded-xl font-semibold text-sm sm:text-base whitespace-nowrap shrink-0"
          data-testid="button-search"
        >
          <Search className="h-4.5 w-4.5 me-2" />
          {t("common.search")}
        </Button>
      </div>
    </form>
  );
}
