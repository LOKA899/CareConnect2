import { useState } from "react";
import { HeartPulse, Loader2, X, CheckCircle2, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";

interface QuickVitalsDrawerProps {
  onClose: () => void;
  onSaved: () => void;
}

export function QuickVitalsDrawer({ onClose, onSaved }: QuickVitalsDrawerProps) {
  const [systolic, setSystolic] = useState("");
  const [diastolic, setDiastolic] = useState("");
  const [heartRate, setHeartRate] = useState("");
  const [weightKg, setWeightKg] = useState("");
  const [oxygenSaturation, setOxygenSaturation] = useState("");
  const [bloodGlucose, setBloodGlucose] = useState("");
  const [temperatureC, setTemperatureC] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const body: Record<string, any> = {};
    if (systolic.trim()) body.systolic = Number(systolic);
    if (diastolic.trim()) body.diastolic = Number(diastolic);
    if (heartRate.trim()) body.heartRate = Number(heartRate);
    if (weightKg.trim()) body.weightKg = weightKg.trim();
    if (oxygenSaturation.trim()) body.oxygenSaturation = Number(oxygenSaturation);
    if (bloodGlucose.trim()) body.bloodGlucose = bloodGlucose.trim();
    if (temperatureC.trim()) body.temperatureC = temperatureC.trim();
    if (notes.trim()) body.notes = notes.trim().slice(0, 200);

    if (Object.keys(body).length === 0 || (Object.keys(body).length === 1 && body.notes)) {
      setError("Enter at least one measurement.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/health-metrics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d?.message || "Could not save vitals.");
      }
      setDone(true);
      window.setTimeout(() => {
        onSaved();
        onClose();
      }, 650);
    } catch (err: any) {
      setError(err?.message || "Could not save vitals.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="rounded-xl border border-teal-200 dark:border-teal-900/70 bg-teal-50/40 dark:bg-teal-950/25 p-3.5 space-y-3"
      data-testid="quick-vitals-drawer"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-teal-900 dark:text-teal-200">
          <HeartPulse className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
          <span>Quick Vitals Log</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="h-6 w-6 grid place-items-center rounded-md text-slate-500 hover:bg-white/70 dark:hover:bg-slate-800"
          aria-label="Close vitals logger"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {done ? (
        <div className="py-3 flex items-center justify-center gap-2 text-xs font-medium text-teal-800 dark:text-teal-300">
          <CheckCircle2 className="h-4 w-4" />
          Vitals saved to your health record
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-0.5 text-[10.5px] text-slate-600 dark:text-slate-400">
              <span>Systolic BP (mmHg)</span>
              <input
                type="number"
                inputMode="numeric"
                min={50}
                max={260}
                value={systolic}
                onChange={(e) => setSystolic(e.target.value)}
                placeholder="120"
                className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-600"
              />
            </label>
            <label className="space-y-0.5 text-[10.5px] text-slate-600 dark:text-slate-400">
              <span>Diastolic BP (mmHg)</span>
              <input
                type="number"
                inputMode="numeric"
                min={30}
                max={160}
                value={diastolic}
                onChange={(e) => setDiastolic(e.target.value)}
                placeholder="80"
                className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-600"
              />
            </label>
            <label className="space-y-0.5 text-[10.5px] text-slate-600 dark:text-slate-400">
              <span>Heart rate (bpm)</span>
              <input
                type="number"
                inputMode="numeric"
                min={30}
                max={220}
                value={heartRate}
                onChange={(e) => setHeartRate(e.target.value)}
                placeholder="72"
                className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-600"
              />
            </label>
            <label className="space-y-0.5 text-[10.5px] text-slate-600 dark:text-slate-400">
              <span>Weight (kg)</span>
              <input
                type="number"
                step="0.1"
                min={1}
                max={400}
                value={weightKg}
                onChange={(e) => setWeightKg(e.target.value)}
                placeholder="74.5"
                className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-600"
              />
            </label>
            <label className="space-y-0.5 text-[10.5px] text-slate-600 dark:text-slate-400">
              <span>SpO₂ (%)</span>
              <input
                type="number"
                inputMode="numeric"
                min={50}
                max={100}
                value={oxygenSaturation}
                onChange={(e) => setOxygenSaturation(e.target.value)}
                placeholder="98"
                className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-600"
              />
            </label>
            <label className="space-y-0.5 text-[10.5px] text-slate-600 dark:text-slate-400">
              <span>Glucose / Temp (°C)</span>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  step="0.1"
                  value={bloodGlucose}
                  onChange={(e) => setBloodGlucose(e.target.value)}
                  placeholder="5.4"
                  className="w-1/2 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-600"
                  aria-label="Blood glucose"
                />
                <input
                  type="number"
                  step="0.1"
                  value={temperatureC}
                  onChange={(e) => setTemperatureC(e.target.value)}
                  placeholder="36.6"
                  className="w-1/2 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-600"
                  aria-label="Temperature Celsius"
                />
              </div>
            </label>
          </div>

          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional note (e.g., morning fasting, after walk)"
            className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-600"
          />

          {error && (
            <div className="flex items-center gap-1.5 text-[11px] text-rose-700 dark:text-rose-300">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center gap-2">
            <Button
              type="submit"
              size="sm"
              disabled={saving}
              className="flex-1 h-8 text-xs bg-teal-700 hover:bg-teal-800 text-white rounded-lg"
              data-testid="button-save-quick-vitals"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin me-1" /> : null}
              Save readings
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onClose}
              className="h-8 text-xs rounded-lg"
            >
              Cancel
            </Button>
          </div>
        </>
      )}
    </form>
  );
}
