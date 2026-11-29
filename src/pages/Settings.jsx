import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useNavigate } from "react-router-dom";
import { startTour } from "../utils/tourGuide";
import { useNotifications } from "../hooks/useNotifications";
import { writeTextFile } from "@tauri-apps/plugin-fs";

const DEFAULT_DAILY_GOAL = 12;

export default function Settings({ onProfileChange, updater }) {
  const {
    settings,
    updateSetting,
    permission: notifPermission,
    requestNotificationPermission,
    error: notifError,
  } = useNotifications();
  const [name, setName] = useState("");
  const [savedMsg, setSavedMsg] = useState("");
  const [goal, setGoal] = useState(String(DEFAULT_DAILY_GOAL));
  const [goalStatus, setGoalStatus] = useState(null);
  const [resetConfirm, setResetConfirm] = useState(false);
  const [resetMsg, setResetMsg] = useState("");
  const [exportStatus, setExportStatus] = useState(null);

  const navigate = useNavigate();

  function handleReplayTour() {
    navigate("/");
    startTour({ isReplay: true });
  }

  useEffect(() => {
    invoke("get_setting", { key: "profile_name" })
      .then((val) => {
        if (val) setName(val);
      })
      .catch(console.error);
    invoke("get_setting", { key: "daily_goal" })
      .then((val) => {
        if (val) setGoal(val);
      })
      .catch(console.error);
  }, []);

  async function handleSaveGoal(e) {
    e.preventDefault();
    const parsed = Number.parseInt(goal, 10);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 500) {
      setGoalStatus({ ok: false, text: "Enter a whole number between 1 and 500." });
      return;
    }
    try {
      await invoke("set_setting", { key: "daily_goal", value: String(parsed) });
      setGoal(String(parsed));
      setGoalStatus({ ok: true, text: `Saved — ${parsed} per day.` });
      setTimeout(() => setGoalStatus(null), 3000);
    } catch (err) {
      console.error(err);
      setGoalStatus({ ok: false, text: "Could not save the goal." });
    }
  }

  async function handleSave(e) {
    e.preventDefault();
    try {
      await invoke("set_setting", { key: "profile_name", value: name.trim() });
      setSavedMsg("Profile name saved successfully!");
      if (onProfileChange) onProfileChange(name.trim());
      setTimeout(() => setSavedMsg(""), 3000);
    } catch (err) {
      console.error(err);
    }
  }

  async function handleExportProgress() {
    setExportStatus(null);
    try {
      const result = await invoke("export_progress");
      // On Android the save dialog yields a content URI that Rust cannot open
      // directly, so the FS plugin performs the write there.
      if (!result.written) {
        await writeTextFile(result.path, result.json);
      }
      setExportStatus({ ok: true, text: `Exported to ${result.path}` });
    } catch (err) {
      if (String(err).includes("cancelled")) return;
      console.error(err);
      setExportStatus({ ok: false, text: "Could not export progress." });
    }
  }

  async function handleResetStats() {
    try {
      await invoke("reset_stats");
      setResetConfirm(false);
      setResetMsg("All quiz statistics and history have been reset.");
      setTimeout(() => setResetMsg(""), 4000);
    } catch (err) {
      console.error(err);
    }
  }

  return (
    <div className="space-y-6 max-w-4xl mx-auto pb-12">
      <div>
        <h1 className="font-serif text-3xl font-semibold tracking-tight text-paper">Settings</h1>
        <p className="text-sm text-paper-muted mt-1 font-sans">
          Manage your local candidate profile, system preferences, and application updates.
        </p>
      </div>

      {/* Profile Section */}
      <div className="border border-dark-border rounded-2xl p-6 bg-dark-card shadow-dock space-y-4">
        <div>
          <h2 className="font-serif text-xl font-semibold text-paper mb-1">Local Profile</h2>
          <p className="text-xs text-paper">
            All candidate data remains strictly local on this device. No cloud sync, external telemetry, or passwords.
          </p>
        </div>

        <form onSubmit={handleSave} className="space-y-4 max-w-md pt-1">
          <div>
            <label htmlFor="profileName" className="block text-xs font-medium text-paper-muted mb-1.5">
              Candidate Display Name
            </label>
            <input
              id="profileName"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Network Engineer Alex"
              className="w-full px-3.5 py-2.5 border border-dark-border rounded-xl text-sm focus:outline-none focus:ring-1 focus:ring-gold text-paper bg-dark-surface"
            />
          </div>

          <div className="flex items-center gap-3">
            <button
              type="submit"
              className="px-6 py-2.5 bg-gold hover:bg-gold-hover text-dark-bg text-xs font-semibold   rounded-full shadow-gold-glow transition-all"
            >
              Save Profile
            </button>
            {savedMsg && (
              <span className="text-xs font-semibold text-sage-light bg-sage/20 px-3 py-1 rounded-full border border-sage/40 shadow-sage-glow">
                {savedMsg}
              </span>
            )}
          </div>
        </form>
      </div>

      {/* Daily Goal Section */}
      <div className="border border-dark-border rounded-2xl p-6 bg-dark-card shadow-dock space-y-4">
        <div>
          <h2 className="font-serif text-xl font-semibold text-paper mb-1">Daily Study Goal</h2>
          <p className="text-xs text-paper font-sans">
            Sets the target used by the study streak panel on your dashboard. Any answer keeps the streak alive;
            the goal only measures how much of today's work is done.
          </p>
        </div>

        <form onSubmit={handleSaveGoal} className="space-y-4 max-w-md pt-1">
          <div>
            <label htmlFor="dailyGoal" className="block text-xs font-medium text-paper-muted mb-1.5">
              Questions per day
            </label>
            <input
              id="dailyGoal"
              type="number"
              min="1"
              max="500"
              inputMode="numeric"
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              className="w-32 px-3.5 py-2.5 border border-dark-border rounded-xl text-sm focus:outline-none focus:ring-1 focus:ring-gold text-paper bg-dark-surface font-mono"
            />
            <p className="text-xs text-paper mt-1.5">
              Between 1 and 500. Default is {DEFAULT_DAILY_GOAL}.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="submit"
              className="px-6 py-2.5 bg-gold hover:bg-gold-hover text-dark-bg text-xs font-semibold   rounded-full shadow-gold-glow transition-all"
            >
              Save Goal
            </button>
            {goalStatus && (
              <span
                className={"text-xs font-semibold px-3 py-1 rounded-full border " + (goalStatus.ok ? "text-sage-light bg-sage/20 border-sage/40" : "text-heart-light bg-heart/15 border-heart/30")}
              >
                {goalStatus.text}
              </span>
            )}
          </div>
        </form>
      </div>

      {/* Notification Settings Section */}
      <div className="border border-dark-border rounded-2xl p-6 bg-dark-card shadow-dock space-y-4">
        <div>
          <h2 className="font-serif text-xl font-semibold text-paper mb-1">
            Notification Settings
          </h2>
          <p className="text-xs text-paper font-sans">
            Gentle, opt-in reminders to support your study routine. You remain in
            control of when and how CCNA Practice notifies you.
          </p>
          {notifError && (
            <p className="text-xs text-heart-light mt-2 font-mono break-words">
              Notification error: {notifError}
            </p>
          )}
        </div>

        <div className="space-y-4 max-w-md pt-1">
          {/* OS-level permission is separate from the in-app opt-in above */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dark-border bg-dark-surface/50 p-3.5">
            <div>
              <p className="text-sm font-medium text-paper">
                System notification permission
              </p>
              <p className="text-xs text-paper-muted mt-0.5">
                {notifPermission === "granted"
                  ? "Granted — reminders can appear on this device."
                  : notifPermission === "denied"
                    ? "Blocked — enable notifications in Android settings to see reminders."
                    : "Checking permission status…"}
              </p>
            </div>
            {notifPermission !== "granted" && notifPermission !== "unknown" && (
              <button
                type="button"
                onClick={requestNotificationPermission}
                className="px-4 py-2 rounded-full bg-gold/15 hover:bg-gold/25 text-gold border border-gold/30 text-xs font-semibold transition-colors"
              >
                Grant permission
              </button>
            )}
          </div>

          <div className="flex items-center justify-between">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settings?.enabled}
                onChange={(e) =>
                  updateSetting("notif_enabled", e.target.checked ? "1" : "0")
                }
                className="w-4 h-4 rounded border border-dark-border text-gold focus:ring-gold bg-dark-surface cursor-pointer"
              />
              <span className="text-sm font-medium text-paper">
                Enable notifications
              </span>
            </label>
            {settings?.enabled ? (
              <span className="text-xs font-medium text-sage-light bg-sage/20 px-3 py-1 rounded-full border border-sage/40 shadow-sage-glow">
                On
              </span>
            ) : (
              <span className="text-xs font-medium text-paper bg-dark-surface/60 px-3 py-1 rounded-full border border-dark-border">
                Off
              </span>
            )}
          </div>

          {settings?.enabled && (
            <div className="space-y-3 pl-8">
              <div>
                <label className="block text-xs font-medium text-paper-muted mb-1.5">
                  Study reminder time
                </label>
                <input
                  type="time"
                  value={settings.reminder_time || "09:00"}
                  onChange={(e) =>
                    updateSetting("notif_reminder_time", e.target.value)
                  }
                  className="w-32 px-3.5 py-2.5 border border-dark-border rounded-xl text-sm focus:outline-none focus:ring-1 focus:ring-gold text-paper bg-dark-surface"
                />
              </div>

              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.streak_at_risk}
                    onChange={(e) =>
                      updateSetting(
                        "notif_streak_at_risk",
                        e.target.checked ? "1" : "0"
                      )
                    }
                    className="w-4 h-4 rounded border border-dark-border text-gold focus:ring-gold bg-dark-surface cursor-pointer"
                  />
                  <span className="text-sm font-medium text-paper">
                    Streak-at-risk reminders
                  </span>
                </label>
              </div>

              <div>
                <label className="block text-xs font-medium text-paper-muted mb-1.5">
                  Review reminder threshold (due questions)
                </label>
                <input
                  type="number"
                  min="1"
                  max="50"
                  value={settings.review_threshold || 3}
                  onChange={(e) =>
                    updateSetting("notif_review_threshold", e.target.value)
                  }
                  className="w-32 px-3.5 py-2.5 border border-dark-border rounded-xl text-sm focus:outline-none focus:ring-1 focus:ring-gold text-paper bg-dark-surface font-mono"
                />
              </div>

              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.weekly_summary}
                    onChange={(e) =>
                      updateSetting(
                        "notif_weekly_summary",
                        e.target.checked ? "1" : "0"
                      )
                    }
                    className="w-4 h-4 rounded border border-dark-border text-gold focus:ring-gold bg-dark-surface cursor-pointer"
                  />
                  <span className="text-sm font-medium text-paper">
                    Weekly learning summary
                  </span>
                </label>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium text-paper-muted mb-1.5">
                  Quiet hours
                </label>
                <div className="flex gap-3">
                  <div className="flex-1">
                    <label className="block text-xs font-medium text-paper-muted mb-1">
                      Start
                    </label>
                    <input
                      type="time"
                      value={settings.quiet_start || "21:00"}
                      onChange={(e) =>
                        updateSetting("notif_quiet_start", e.target.value)
                      }
                      className="w-full px-3.5 py-2.5 border border-dark-border rounded-xl text-sm focus:outline-none focus:ring-1 focus:ring-gold text-paper bg-dark-surface"
                    />
                  </div>
                  <div className="flex-1">
                    <label className="block text-xs font-medium text-paper-muted mb-1">
                      End
                    </label>
                    <input
                      type="time"
                      value={settings.quiet_end || "08:00"}
                      onChange={(e) => updateSetting("notif_quiet_end", e.target.value)}
                      className="w-full px-3.5 py-2.5 border border-dark-border rounded-xl text-sm focus:outline-none focus:ring-1 focus:ring-gold text-paper bg-dark-surface"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
          </div>

          <div className="pt-4 border-t border-dark-border">
            <h3 className="text-xs font-semibold text-paper-muted mb-3">
              Preview
            </h3>
            <div className="flex items-start gap-3 p-4 rounded-xl bg-dark-surface/50 border border-dark-border/50">
              <span className="w-8 h-8 text-gold shrink-0">
                🔔
              </span>
              <div className="flex-1">
                <p className="text-sm font-semibold text-paper">
                  Time for a little networking practice?
                </p>
                <p className="text-xs text-paper-muted">
                  Your daily study reminder is ready.
                </p>
              </div>
            </div>
          </div>
        </div>

      {/* Software Updates Section */}
      <div className="border border-dark-border rounded-2xl p-6 bg-dark-card shadow-dock space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-serif text-xl font-semibold text-paper mb-1">Application Updates</h2>
            <p className="text-xs text-paper font-sans">
              Verify your installation against verified signed releases.
            </p>
          </div>
          <span className="text-xs font-mono text-gold bg-gold/10 px-3 py-1 rounded-full border border-gold/30">
            Version {updater?.currentVersion || "Loading..."}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            disabled={updater?.status === "checking" || updater?.status === "downloading"}
            onClick={() => updater?.checkForUpdates()}
            className="px-5 py-2.5 bg-dark-surface hover:bg-dark-elevated text-paper hover:text-gold border border-dark-border text-xs font-semibold   rounded-full transition-colors flex items-center gap-2 disabled:opacity-40"
          >
            {updater?.status === "checking" && (
              <span className="w-3.5 h-3.5 rounded-full border-2 border-gold border-t-transparent animate-spin" />
            )}
            <span>
              {updater?.status === "checking"
                ? "Checking..."
                : updater?.status === "downloading"
                ? "Downloading..."
                : "Check for Updates"}
            </span>
          </button>

          {updater?.status === "up-to-date" && (
            <span className="text-xs font-medium text-sage-light bg-sage/20 px-3.5 py-1.5 rounded-full border border-sage/40 shadow-sage-glow">
              ✓ App is up to date (v{updater.currentVersion})
            </span>
          )}

          {updater?.status === "available" && (
            <button
              type="button"
              onClick={() => updater.setShowModal(true)}
              className="text-xs font-semibold text-dark-bg bg-gold px-3.5 py-1.5 rounded-full shadow-gold-glow animate-pulse"
            >
              Update Available (v{updater.updateInfo?.version})
            </button>
          )}

          {updater?.status === "error" && (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-heart-light bg-heart/15 px-3.5 py-1.5 rounded-full border border-heart/30 inline-flex items-center gap-1.5">
                <svg className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
                {updater.errorMessage?.toLowerCase().includes("404") ||
                updater.errorMessage?.toLowerCase().includes("manifest") ||
                updater.errorMessage?.toLowerCase().includes("not found")
                  ? "Update manifest not found. Please ensure the latest release includes the updater files (latest.json + .sig)."
                  : updater.errorMessage || "Unable to reach update service."}
              </span>
              {updater.errorMessage &&
                !updater.errorMessage.toLowerCase().includes("404") && (
                  <span className="text-xs font-mono text-paper px-3.5">
                    {updater.errorMessage}
                  </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Feature Tour Section */}
      <div className="border border-dark-border rounded-2xl p-6 bg-dark-card shadow-dock space-y-4">
        <div>
          <h2 className="font-serif text-xl font-semibold text-paper mb-1">Feature Tour</h2>
          <p className="text-xs text-paper font-sans">
            Take another look at the app's main features.
          </p>
        </div>

        <div className="pt-1">
          <button
            type="button"
            onClick={handleReplayTour}
            className="px-5 py-2.5 bg-dark-surface hover:bg-dark-elevated text-paper hover:text-gold border border-dark-border text-xs font-semibold   rounded-full transition-colors flex items-center gap-2 cursor-pointer"
          >
            <svg className="w-4 h-4 text-gold" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            <span>Replay Feature Tour</span>
          </button>
        </div>
      </div>

      {/* Blueprint Info */}
      <div className="border border-dark-border rounded-2xl p-6 bg-dark-card shadow-dock space-y-4">
        <div>
          <h2 className="font-serif text-xl font-semibold text-paper mb-1">CCNA 2.0 Blueprint Allocation</h2>
          <p className="text-xs text-paper">
            Exam simulations strictly mirror the 100-question distribution across the 5 core blueprint domains:
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="flex justify-between p-3.5 rounded-xl bg-dark-surface/60 border border-dark-border">
            <span className="font-medium text-paper">Network Infrastructure</span>
            <span className="text-peach font-mono font-semibold">25% (25 Qs)</span>
          </div>
          <div className="flex justify-between p-3.5 rounded-xl bg-dark-surface/60 border border-dark-border">
            <span className="font-medium text-paper">Switching & Network Access</span>
            <span className="text-peach font-mono font-semibold">25% (25 Qs)</span>
          </div>
          <div className="flex justify-between p-3.5 rounded-xl bg-dark-surface/60 border border-dark-border">
            <span className="font-medium text-paper">IP Routing</span>
            <span className="text-peach font-mono font-semibold">20% (20 Qs)</span>
          </div>
          <div className="flex justify-between p-3.5 rounded-xl bg-dark-surface/60 border border-dark-border">
            <span className="font-medium text-paper">Services & Security</span>
            <span className="text-peach font-mono font-semibold">20% (20 Qs)</span>
          </div>
          <div className="flex justify-between p-3.5 rounded-xl bg-dark-surface/60 border border-dark-border sm:col-span-2">
            <span className="font-medium text-paper">AI, NetOps & Automation</span>
            <span className="text-peach font-mono font-semibold">10% (10 Qs)</span>
          </div>
        </div>
      </div>

      {/* Export Progress */}
      <div className="border border-dark-border rounded-2xl p-6 bg-dark-card shadow-dock space-y-4">
        <div>
          <h2 className="font-serif text-xl font-semibold text-paper mb-1">Export Progress</h2>
          <p className="text-xs text-paper-muted">
            Save per-domain accuracy, streaks, and total questions answered to a JSON file. Everything stays on this device.
          </p>
        </div>
        {exportStatus && (
          <p className={`text-xs font-sans ${exportStatus.ok ? "text-sage-light" : "text-heart-light"}`}>
            {exportStatus.text}
          </p>
        )}
        <button
          type="button"
          onClick={handleExportProgress}
          className="px-5 py-2.5 rounded-full bg-gold hover:bg-gold-hover text-dark-bg text-xs font-semibold shadow-gold-glow transition-all"
        >
          Export progress as JSON
        </button>
      </div>

      {/* Danger Zone: Reset Stats */}
      <div className="border border-heart/30 rounded-2xl p-6 bg-heart/5 shadow-dock space-y-4">
        <div>
          <h2 className="font-serif text-xl font-semibold text-heart-light mb-1">Reset Statistics</h2>
          <p className="text-xs text-paper-muted">
            Clear all previous quiz attempts and exam history records. Question bank items will not be deleted.
          </p>
        </div>

        {resetMsg && (
          <div className="text-xs font-semibold text-sage-light bg-sage/20 p-3 rounded-xl border border-sage/40">
            {resetMsg}
          </div>
        )}

        {!resetConfirm ? (
          <button
            onClick={() => setResetConfirm(true)}
            className="px-5 py-2.5 border border-heart/40 text-heart-light hover:bg-heart/15 text-xs font-semibold   rounded-full transition-colors"
          >
            Reset Quiz &amp; Exam Progress
          </button>
        ) : (
          <div className="p-4 bg-dark-card border border-heart/40 rounded-2xl max-w-md space-y-3 shadow-dock">
            <p className="text-xs text-heart-light font-medium">
              Are you sure? This action cannot be undone.
            </p>
            <div className="flex gap-2">
              <button
                onClick={handleResetStats}
                className="px-4 py-1.5 bg-heart hover:bg-heart-hover text-dark-bg text-xs font-semibold rounded-full shadow-heart-glow"
              >
                Yes, Clear All Progress
              </button>
              <button
                onClick={() => setResetConfirm(false)}
                className="px-4 py-1.5 border border-dark-border hover:bg-dark-surface text-paper-muted text-xs font-medium rounded-full"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
