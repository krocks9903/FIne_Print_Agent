"use client";

import {
  DEFAULT_REMINDER_PREFS,
  REMINDER_TIMING_OPTIONS,
  reminderCountLabel,
  resolveLeadDays,
  type ReminderPrefs,
} from "@/lib/reminderPrefs";

interface Props {
  value: ReminderPrefs;
  onChange: (next: ReminderPrefs) => void;
  disabled?: boolean;
}

/** Ask how many reminders and when (days before the deadline). */
export function ReminderTimingFields({ value, onChange, disabled }: Props) {
  const toggleLead = (days: number) => {
    const has = value.leadDays.includes(days);
    onChange({
      ...value,
      leadDays: has
        ? value.leadDays.filter((d) => d !== days)
        : [...value.leadDays, days].sort((a, b) => b - a),
    });
  };

  const leads = resolveLeadDays(value);
  const empty = !value.includeDueDay && leads.length === 0;

  return (
    <fieldset className="reminder-timing" disabled={disabled}>
      <legend className="reminder-timing__legend">How many reminders, and when?</legend>
      <p className="reminder-timing__hint">
        FinePrint can remind you on the deadline and/or several days before. Pick what you want
        for each deadline.
      </p>
      <label className="reminder-timing__option">
        <input
          type="checkbox"
          checked={value.includeDueDay}
          onChange={(e) => onChange({ ...value, includeDueDay: e.target.checked })}
        />
        <span>On the deadline day</span>
      </label>
      {REMINDER_TIMING_OPTIONS.map((opt) => (
        <label key={opt.days} className="reminder-timing__option">
          <input
            type="checkbox"
            checked={value.leadDays.includes(opt.days)}
            onChange={() => toggleLead(opt.days)}
          />
          <span>{opt.label}</span>
        </label>
      ))}
      <label className="reminder-timing__field">
        <span>Extra days before (optional)</span>
        <input
          type="text"
          inputMode="numeric"
          placeholder="e.g. 21, 45"
          value={value.customDays}
          onChange={(e) => onChange({ ...value, customDays: e.target.value })}
        />
      </label>
      <p className={`reminder-timing__count${empty ? " reminder-timing__count--bad" : ""}`}>
        {empty
          ? "Select at least one time above."
          : `${reminderCountLabel(value)}${
              leads.length
                ? ` · before: ${leads.map((d) => `${d}d`).join(", ")}`
                : ""
            }${value.includeDueDay ? " · plus due day" : ""}`}
      </p>
    </fieldset>
  );
}

export { DEFAULT_REMINDER_PREFS };
export type { ReminderPrefs };
