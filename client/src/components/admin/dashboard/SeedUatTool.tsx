import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Sprout, CheckCircle2, Circle, RefreshCw, Copy, Eye, EyeOff,
  User, Stethoscope, Calendar, Wallet,
} from "lucide-react";
import { useToast as useToastHook } from "@/hooks/use-toast";

interface SeedStatus {
  patient1:     boolean;
  patient2:     boolean;
  physio:       boolean;
  physician:    boolean;
  appointments: number;
}

interface SeedAccount {
  role:     string;
  name:     string;
  email:    string;
  password: string;
}

interface SeedCounts {
  users:        number;
  providers:    number;
  services:     number;
  officeHours:  number;
  appointments: number;
  wallets:      number;
  payments:     number;
  reviews:      number;
}

interface SeedResult {
  accounts:      SeedAccount[];
  created:       SeedCounts;
  alreadyExists: boolean;
}

function StatusDot({ active, label, existsLabel, missingLabel }: { active: boolean; label: string; existsLabel: string; missingLabel: string }) {
  return (
    <div className="flex items-center gap-2 py-1.5 px-3 rounded-md bg-muted/40">
      {active
        ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
        : <Circle className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
      }
      <span className="text-sm text-muted-foreground">{label}</span>
      <Badge
        variant={active ? "outline" : "secondary"}
        className={`ml-auto text-xs ${active ? "text-emerald-600 dark:text-emerald-400 border-emerald-300 dark:border-emerald-700" : ""}`}
        data-testid={`badge-seed-${label.toLowerCase().replace(/\s+/g, "-")}`}
      >
         {active ? existsLabel : missingLabel}
      </Badge>
    </div>
  );
}

function CreatedCountRow({ label, value }: { label: string; value: number }) {
  if (value === 0) return null;
  return (
    <div className="flex items-center justify-between text-sm py-0.5">
      <span className="text-muted-foreground">{label}</span>
      <Badge variant="outline" className="font-mono text-xs text-emerald-600 dark:text-emerald-400">
        +{value}
      </Badge>
    </div>
  );
}

function AccountCard({ acct }: { acct: SeedAccount }) {
  const { t } = useTranslation();
  const [showPw, setShowPw] = useState(false);
  const { toast } = useToastHook();

  function copy(val: string, label: string) {
    navigator.clipboard.writeText(val).then(() => {
      toast({ title: String(t("admin.config.field_copied", { label, defaultValue: "{{label}} copied" })), description: val });
    }).catch(() => {});
  }

  const isProvider = acct.role === "provider";

  return (
    <div
      className="rounded-md border bg-muted/30 p-3 space-y-2"
      data-testid={`card-seed-account-${acct.email}`}
    >
      <div className="flex items-center gap-2">
        {isProvider
          ? <Stethoscope className="h-4 w-4 text-blue-500 shrink-0" />
          : <User className="h-4 w-4 text-violet-500 shrink-0" />
        }
        <span className="text-sm font-medium">{acct.name}</span>
        <Badge
          variant="outline"
          className={`ms-auto text-xs capitalize ${isProvider ? "text-blue-600 dark:text-blue-400" : "text-violet-600 dark:text-violet-400"}`}
        >
          {String(t(`admin.config.role_${acct.role}`, { defaultValue: acct.role }))}
        </Badge>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground font-mono truncate">{acct.email}</span>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6 shrink-0"
            onClick={() => copy(acct.email, String(t("admin.config.email", { defaultValue: "Email" })))}
            data-testid={`button-copy-email-${acct.email}`}
          >
            <Copy className="h-3 w-3" />
          </Button>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground font-mono">
            {showPw ? acct.password : "•".repeat(acct.password.length)}
          </span>
          <div className="flex gap-1 shrink-0">
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              onClick={() => setShowPw((p) => !p)}
              data-testid={`button-toggle-pw-${acct.email}`}
            >
              {showPw ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              onClick={() => copy(acct.password, String(t("admin.config.password", { defaultValue: "Password" })))}
              data-testid={`button-copy-pw-${acct.email}`}
            >
              <Copy className="h-3 w-3" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function SeedUatTool() {
  const { toast } = useToast();
  const { t } = useTranslation();
  const c = (key: string, fallback: string, options?: Record<string, unknown>) =>
    String(t(`admin.config.${key}`, { defaultValue: fallback, ...options }));
  const [result, setResult] = useState<SeedResult | null>(null);

  const { data: status, refetch: refetchStatus, isLoading: statusLoading } =
    useQuery<SeedStatus>({
      queryKey: ["/api/admin/dev/seed/status"],
      refetchOnWindowFocus: false,
    });

  const seedMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/dev/seed/execute");
      return res.json() as Promise<SeedResult>;
    },
    onSuccess: (data) => {
      setResult(data);
      refetchStatus();
      queryClient.invalidateQueries({ queryKey: ["/api/admin/dev/reset/history"] });
      const newCount = Object.values(data.created).reduce((a, b) => a + b, 0);
       toast({
         title: data.alreadyExists ? c("uat_already_seeded", "UAT data already seeded") : c("uat_seeded", "UAT data seeded"),
        description: data.alreadyExists
           ? c("all_accounts_exist", "All accounts already exist — no changes made.")
           : c("created_records", "Created {{count}} records across 4 UAT accounts.", { count: newCount }),
      });
    },
    onError: (err: Error) => {
       toast({ title: c("seed_failed", "Seed failed"), description: err.message, variant: "destructive" });
    },
  });

  const allPresent = status?.patient1 && status?.patient2 && status?.physio && status?.physician;

  return (
    <div className="space-y-6 max-w-2xl">

      {/* Header card */}
      <Card className="border-emerald-300/50 dark:border-emerald-700/40 bg-emerald-50/40 dark:bg-emerald-950/10">
        <CardHeader>
          <div className="flex items-center gap-2">
            <Sprout className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
             <CardTitle className="text-emerald-700 dark:text-emerald-400">{c("seed_uat_data", "Seed UAT data")}</CardTitle>
          </div>
          <CardDescription>
             {c("seed_description", "Populates the platform with 2 member and 2 provider accounts, services, scheduled appointments, wallets, and reviews — ready for end-to-end UAT testing. Safe to run multiple times; existing accounts are never overwritten.")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">

          {/* Account status */}
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">
               {c("seed_account_status", "Seed account status")}
            </p>
              <StatusDot active={!!status?.patient1} label={c("uat_member_one", "Emma Kovács (member)")} existsLabel={c("exists", "exists")} missingLabel={c("missing", "missing")} />
              <StatusDot active={!!status?.patient2} label={c("uat_member_two", "Dávid Barros (member)")} existsLabel={c("exists", "exists")} missingLabel={c("missing", "missing")} />
              <StatusDot active={!!status?.physio} label={c("uat_rehabilitation_provider", "Dr. Anna Szabó (rehabilitation)")} existsLabel={c("exists", "exists")} missingLabel={c("missing", "missing")} />
              <StatusDot active={!!status?.physician} label={c("uat_physician_provider", "Dr. Bence Molnár (physician)")} existsLabel={c("exists", "exists")} missingLabel={c("missing", "missing")} />
            {status && (
              <div className="flex items-center gap-2 py-1.5 px-3 rounded-md bg-muted/40">
                <Calendar className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                 <span className="text-sm text-muted-foreground">{c("appointments_seeded", "Appointments seeded")}</span>
                <Badge variant="outline" className="ml-auto font-mono text-xs">
                  {status.appointments}
                </Badge>
              </div>
            )}
          </div>

          <div className="flex gap-2 pt-1">
            <Button
              onClick={() => seedMutation.mutate()}
              disabled={seedMutation.isPending}
              className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white"
              data-testid="button-seed-uat"
            >
              <Sprout className="h-4 w-4 mr-2" />
              {seedMutation.isPending
                 ? c("seeding", "Seeding…")
                : allPresent
                   ? c("reseed_idempotent", "Re-seed (idempotent)")
                   : c("seed_uat_data", "Seed UAT data")
              }
            </Button>
            <Button
              variant="outline"
              size="icon"
              onClick={() => refetchStatus()}
              disabled={statusLoading}
              data-testid="button-refresh-seed-status"
               title={c("refresh_status", "Refresh status")}
            >
              <RefreshCw className={`h-4 w-4 ${statusLoading ? "animate-spin" : ""}`} />
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Result — credentials */}
      {result && (
        <Card className="border-emerald-300 dark:border-emerald-700">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
               {result.alreadyExists ? c("existing_credentials", "Existing credentials") : c("seed_complete_credentials", "Seed complete — credentials")}
            </CardTitle>
            <CardDescription>
              {result.alreadyExists
                 ? c("no_data_modified", "All accounts already existed. No data was modified.")
                 : c("uat_workflows", "Use these accounts to walk through the full booking, payment, and review workflows.")
              }
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">

            {/* Created counts */}
            {!result.alreadyExists && (
              <>
                <div className="rounded-md bg-muted/40 px-3 py-2 space-y-1">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">
                     {c("records_created", "Records created")}
                  </p>
                  <CreatedCountRow label={c("users", "Users")}               value={result.created.users} />
                  <CreatedCountRow label={c("providers", "Providers")}       value={result.created.providers} />
                  <CreatedCountRow label={c("services", "Services")}         value={result.created.services} />
                  <CreatedCountRow label={c("office_hours", "Office hours")} value={result.created.officeHours} />
                  <CreatedCountRow label={c("appointments", "Appointments")} value={result.created.appointments} />
                  <CreatedCountRow label={c("wallets", "Wallets")}           value={result.created.wallets} />
                  <CreatedCountRow label={c("payments", "Payments")}         value={result.created.payments} />
                  <CreatedCountRow label={c("reviews", "Reviews")}           value={result.created.reviews} />
                </div>
                <Separator />
              </>
            )}

            {/* Account cards */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                 {c("login_credentials", "Login credentials")}
              </p>
              {result.accounts.map((acct) => (
                <AccountCard key={acct.email} acct={acct} />
              ))}
            </div>

            {/* UAT scenario hints */}
            <div className="rounded-md border bg-blue-50/50 dark:bg-blue-950/20 border-blue-200 dark:border-blue-800 p-3 space-y-1.5">
              <p className="text-xs font-semibold text-blue-700 dark:text-blue-400 uppercase tracking-wide">
                 {c("uat_scenarios", "UAT scenarios covered")}
              </p>
              <ul className="text-xs text-blue-700/80 dark:text-blue-300/80 space-y-1 list-disc list-inside">
                 <li>{c("uat_scenario_booking", "Member booking flow (online, home, clinic)")}</li>
                 <li>{c("uat_scenario_provider", "Provider dashboard — upcoming &amp; past appointments")}</li>
                 <li>{c("uat_scenario_review", "Review submission (2 completed appointments pre-seeded)")}</li>
                 <li>{c("uat_scenario_wallet", "Wallet balance — members have $150 / $200 pre-loaded")}</li>
                 <li>{c("uat_scenario_profiles", "Provider profiles visible on /providers listing")}</li>
              </ul>
            </div>
          </CardContent>
        </Card>
      )}

    </div>
  );
}
