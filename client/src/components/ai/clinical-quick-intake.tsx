import { useState } from "react";
import { ArrowRight, ClipboardPlus, PhoneCall, X } from "lucide-react";
import { Button } from "@/components/ui/button";

interface ClinicalQuickIntakeProps {
  onClose: () => void;
  onSubmitPrompt: (prompt: string) => void;
}

const SPECIALTY_OPTIONS = [
  "General Practitioner",
  "Cardiology",
  "Physiotherapy",
  "Nursing / Home Care",
  "Mental Health",
  "Pediatrics",
  "Dermatology",
];

const VISIT_MODES = [
  { id: "any", label: "Any" },
  { id: "online", label: "Video call" },
  { id: "clinic", label: "Clinic" },
  { id: "home", label: "Home visit" },
];

const RED_FLAGS = [
  "Severe chest pain or pressure",
  "Difficulty breathing at rest",
  "Sudden weakness, numbness, or slurred speech",
  "Uncontrolled bleeding or severe allergic reaction",
];

export function ClinicalQuickIntake({ onClose, onSubmitPrompt }: ClinicalQuickIntakeProps) {
  const [specialty, setSpecialty] = useState("General Practitioner");
  const [visitMode, setVisitMode] = useState("any");
  const [duration, setDuration] = useState("Few days");
  const [note, setNote] = useState("");
  const [redFlagChecked, setRedFlagChecked] = useState(false);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (redFlagChecked) return;
    const modeText = visitMode === "any" ? "any visit type" : `${visitMode} visit`;
    const prompt = [
      `Help me coordinate care: I'm looking for ${specialty} (${modeText}), timeframe/duration: ${duration}.`,
      note.trim() ? `Visit reason note: ${note.trim()}.` : "",
      "Please search top-rated approved providers in my country, compare their prices and reviews in a clean table, and scan earliest open slots for the top match.",
    ]
      .filter(Boolean)
      .join(" ");
    onSubmitPrompt(prompt);
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-xl border border-teal-200 dark:border-teal-900/70 bg-white dark:bg-slate-900/80 p-3.5 space-y-3"
      data-testid="clinical-quick-intake"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-teal-900 dark:text-teal-200">
          <ClipboardPlus className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
          <span>Pre-Visit Care Intake</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="h-6 w-6 grid place-items-center rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          aria-label="Close intake"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Emergency red-flag screening */}
      <label className="flex items-start gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-2.5 cursor-pointer text-[11px] leading-snug text-slate-700 dark:text-slate-300">
        <input
          type="checkbox"
          checked={redFlagChecked}
          onChange={(e) => setRedFlagChecked(e.target.checked)}
          className="mt-0.5 accent-rose-600"
        />
        <span>
          Any urgent red-flag symptoms? ({RED_FLAGS.slice(0, 2).join(", ")}, stroke signs, or severe bleeding)
        </span>
      </label>

      {redFlagChecked ? (
        <div className="rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 space-y-1.5 text-xs text-rose-900 dark:text-rose-100">
          <div className="font-semibold flex items-center gap-1.5">
            <PhoneCall className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
            Seek emergency care immediately
          </div>
          <p className="text-[11.5px] leading-relaxed">
            Do not wait for an appointment. Call <strong className="font-mono">112</strong> or{" "}
            <strong className="font-mono">115</strong> right away, or go to the nearest emergency department.
          </p>
        </div>
      ) : (
        <>
          <div className="space-y-1">
            <span className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">Care specialty</span>
            <select
              value={specialty}
              onChange={(e) => setSpecialty(e.target.value)}
              className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-600"
            >
              {SPECIALTY_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <span className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">Visit mode</span>
              <div className="grid grid-cols-2 gap-1">
                {VISIT_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setVisitMode(m.id)}
                    className={`h-7 rounded-md text-[10.5px] font-medium border transition-colors ${
                      visitMode === m.id
                        ? "border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-200"
                        : "border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-900"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <span className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">How long / urgency</span>
              <select
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
                className="w-full h-[60px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-600"
              >
                <option value="Routine / check-up">Routine check-up</option>
                <option value="Started today">Started today</option>
                <option value="Few days">A few days</option>
                <option value="Weeks or ongoing">Weeks / ongoing</option>
                <option value="Follow-up visit">Follow-up visit</option>
              </select>
            </div>
          </div>

          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Brief non-sensitive reason (e.g., annual labs, knee pain, refill)"
            className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-600"
          />

          <Button
            type="submit"
            size="sm"
            className="w-full h-8 justify-between text-xs bg-teal-700 hover:bg-teal-800 text-white rounded-lg"
            data-testid="button-submit-intake"
          >
            <span>Match providers & scan open slots</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </>
      )}
    </form>
  );
}
