import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

// Supabase setup:
// 1) Replace the placeholders below with your Supabase project URL and anon key.
// 2) You can find these in Supabase: Project Settings -> API.
const SUPABASE_URL = "https://fowviwwxrlxfnvcartnp.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_Q2wkqV0vSCifIQRpfpZ5Tg_XuZZ_B8h";

// Build for production:
// 1) Install dependencies: `npm install`
// 2) Build native apps: `npm run tauri:build`

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// -----------------------------
// Database logic
// -----------------------------
const statsState = {
  id: null,
  total_sessions: 0,
  today_sessions: 0,
  longest_streak: 0,
  last_session_date: null,
  sync_code_hash: null
};

async function getSessionUser() {
  const { data: sessionData } = await supabase.auth.getSession();
  if (sessionData.session?.user) {
    return sessionData.session.user;
  }

  const { data, error } = await supabase.auth.signInAnonymously();
  if (error) {
    throw error;
  }
  return data.user;
}

async function fetchOrCreateStatsRow(userId) {
  const { data, error } = await supabase
    .from("pomodoro_stats")
    .select("*")
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (data) {
    Object.assign(statsState, data);
    return data;
  }

  const { data: inserted, error: insertError } = await supabase
    .from("pomodoro_stats")
    .insert({
      id: userId,
      total_sessions: 0,
      today_sessions: 0,
      longest_streak: 0,
      last_session_date: null
    })
    .select()
    .single();

  if (insertError) {
    throw insertError;
  }

  Object.assign(statsState, inserted);
  return inserted;
}

async function fetchOrCreateStatsRowBySync(syncCodeHash) {
  const { data, error } = await supabase
    .from("pomodoro_stats")
    .select("*")
    .eq("sync_code_hash", syncCodeHash)
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (data) {
    Object.assign(statsState, data);
    return data;
  }

  const { data: inserted, error: insertError } = await supabase
    .from("pomodoro_stats")
    .insert({
      id: crypto.randomUUID(),
      total_sessions: 0,
      today_sessions: 0,
      longest_streak: 0,
      last_session_date: null,
      sync_code_hash: syncCodeHash
    })
    .select()
    .single();

  if (insertError) {
    throw insertError;
  }

  Object.assign(statsState, inserted);
  return inserted;
}

function getLocalDateString(date) {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getYesterdayString() {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  return getLocalDateString(yesterday);
}

async function updateStatsAfterSession() {
  const today = getLocalDateString(new Date());
  const yesterday = getYesterdayString();

  let todaySessions =
    statsState.last_session_date === today
      ? statsState.today_sessions + 1
      : 1;

  let currentStreak =
    Number(localStorage.getItem("pomodoro_current_streak")) || 0;

  if (statsState.last_session_date === today) {
    currentStreak = Math.max(currentStreak, 1);
  } else if (statsState.last_session_date === yesterday) {
    currentStreak = currentStreak + 1 || 1;
  } else {
    currentStreak = 1;
  }

  localStorage.setItem("pomodoro_current_streak", `${currentStreak}`);

  const updated = {
    total_sessions: statsState.total_sessions + 1,
    today_sessions: todaySessions,
    longest_streak: Math.max(statsState.longest_streak, currentStreak),
    last_session_date: today
  };

  let updateQuery = supabase.from("pomodoro_stats").update(updated);
  if (statsState.sync_code_hash) {
    updateQuery = updateQuery.eq("sync_code_hash", statsState.sync_code_hash);
  } else {
    updateQuery = updateQuery.eq("id", statsState.id);
  }

  const { data, error } = await updateQuery.select().single();

  if (error) {
    throw error;
  }

  Object.assign(statsState, data);
  renderStats();
}

// -----------------------------
// Timer logic
// -----------------------------
const FOCUS_DURATION = 25 * 60;
const BREAK_DURATION = 5 * 60;
let mode = "focus";
let remainingSeconds = FOCUS_DURATION;
let timerInterval = null;
let isPaused = false;

const timerDisplay = document.getElementById("timer-display");
const modeLabel = document.getElementById("mode-label");
const startButton = document.getElementById("start-btn");
const resetButton = document.getElementById("reset-btn");
const themeToggle = document.getElementById("theme-toggle");
const themeIcon = document.getElementById("theme-icon");
const syncToggle = document.getElementById("sync-toggle");
const syncPanel = document.getElementById("sync-panel");
const syncInput = document.getElementById("sync-input");
const syncEdit = document.getElementById("sync-edit");
const syncSave = document.getElementById("sync-save");
const syncClear = document.getElementById("sync-clear");
const syncStatus = document.getElementById("sync-status");

const totalSessionsEl = document.getElementById("total-sessions");
const todaySessionsEl = document.getElementById("today-sessions");

function formatTime(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${`${mins}`.padStart(2, "0")}:${`${secs}`.padStart(2, "0")}`;
}

function renderTimer() {
  timerDisplay.textContent = formatTime(remainingSeconds);
}

function renderMode() {
  modeLabel.textContent = mode === "focus" ? "Focus" : "Break";
}

function renderStats() {
  totalSessionsEl.textContent = statsState.total_sessions;
  todaySessionsEl.textContent = statsState.today_sessions;
}

function startTimer() {
  if (timerInterval) {
    return;
  }

  isPaused = false;
  updateStartEnabled();
  timerDisplay.classList.add("running");
  timerDisplay.classList.remove("paused");
  timerInterval = setInterval(async () => {
    remainingSeconds -= 1;
    renderTimer();

    if (remainingSeconds <= 0) {
      if (mode === "focus") {
        try {
          await updateStatsAfterSession();
        } catch (error) {
          console.error("Failed to update Supabase stats:", error);
        }
        mode = "break";
        remainingSeconds = BREAK_DURATION;
        renderMode();
        renderTimer();
      } else {
        clearInterval(timerInterval);
        timerInterval = null;
        mode = "focus";
        remainingSeconds = FOCUS_DURATION;
        timerDisplay.classList.remove("running");
        timerDisplay.classList.remove("paused");
        isPaused = false;
        setStartLabel();
        setStartState();
        renderMode();
        updateStartEnabled();
        renderTimer();
      }
    }
  }, 1000);
  setStartLabel();
  setStartState();
}

function pauseTimer() {
  clearInterval(timerInterval);
  timerInterval = null;
  if (remainingSeconds < getModeDuration()) {
    isPaused = true;
    setStartLabel();
    setStartState();
    timerDisplay.classList.remove("running");
    timerDisplay.classList.add("paused");
    updateStartEnabled();
  }
}

function resetTimer() {
  pauseTimer();
  mode = "focus";
  remainingSeconds = FOCUS_DURATION;
  isPaused = false;
  setStartLabel();
  setStartState();
  timerDisplay.classList.remove("running");
  timerDisplay.classList.remove("paused");
  renderMode();
  updateStartEnabled();
  renderTimer();
}

function wireEvents() {
  startButton.addEventListener("click", togglePause);
  resetButton.addEventListener("click", resetTimer);
  themeToggle.addEventListener("click", toggleTheme);
  syncToggle.addEventListener("click", toggleSyncPanel);
  syncSave.addEventListener("click", handleSyncSave);
  syncClear.addEventListener("click", handleSyncClear);
  syncEdit.addEventListener("click", handleSyncEdit);
  document.addEventListener("click", handleOutsideSyncClick);
  syncInput.addEventListener("input", sanitizeSyncInput);
}

function applyTheme(theme) {
  if (theme === "light") {
    document.body.setAttribute("data-theme", "light");
    themeIcon.textContent = "☾";
  } else {
    document.body.removeAttribute("data-theme");
    themeIcon.textContent = "☀";
  }
}

function togglePause() {
  if (timerInterval) {
    pauseTimer();
  } else if (remainingSeconds < getModeDuration()) {
    startTimer();
  } else {
    startTimer();
  }
}

function setStartLabel() {
  startButton.textContent = timerInterval ? "Pause" : "Start";
}

function setStartState() {
  if (timerInterval) {
    startButton.classList.remove("primary");
    startButton.classList.add("danger");
  } else {
    startButton.classList.add("primary");
    startButton.classList.remove("danger");
  }
}

function updateStartEnabled() {
  startButton.disabled = false;
}

function getModeDuration() {
  return mode === "focus" ? FOCUS_DURATION : BREAK_DURATION;
}

function toggleTheme() {
  const current = document.body.getAttribute("data-theme") || "dark";
  const next = current === "dark" ? "light" : "dark";
  applyTheme(next);
  localStorage.setItem("pomodoro_theme", next);
}

function toggleSyncPanel(event) {
  event.stopPropagation();
  syncPanel.classList.toggle("open");
  syncPanel.setAttribute(
    "aria-hidden",
    syncPanel.classList.contains("open") ? "false" : "true"
  );
  if (syncPanel.classList.contains("open")) {
    syncInput.focus();
  }
}

function handleOutsideSyncClick(event) {
  if (
    syncPanel.classList.contains("open") &&
    !syncPanel.contains(event.target) &&
    !syncToggle.contains(event.target)
  ) {
    syncPanel.classList.remove("open");
    syncPanel.setAttribute("aria-hidden", "true");
  }
}

function normalizeSyncCode(code) {
  return code.trim().toUpperCase();
}

function sanitizeSyncInput() {
  syncInput.value = syncInput.value
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 6);
  if (syncInput.value.length < 6) {
    setSyncStatusWithType("Code must be 6 letters", "error", true);
  } else {
    syncStatus.textContent = "";
    syncStatus.classList.remove("success", "error");
  }
}

async function hashSyncCode(code) {
  const encoder = new TextEncoder();
  const data = encoder.encode(code);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function applySyncCode(code) {
  const cleaned = code.trim();
  if (!/^[A-Z]{6}$/.test(cleaned.toUpperCase())) {
    throw new Error("Sync code must be exactly 6 letters.");
  }

  const normalized = normalizeSyncCode(code);
  const syncHash = await hashSyncCode(normalized);

  const { error } = await supabase.auth.updateUser({
    data: { sync_code_hash: syncHash }
  });

  if (error) {
    throw error;
  }

  await supabase.auth.refreshSession();

  localStorage.setItem("pomodoro_sync_code", normalized);
  statsState.sync_code_hash = syncHash;
  await fetchOrCreateStatsRowBySync(syncHash);
  renderStats();
  lockSyncInput(normalized);
  setSyncStatusWithType("Syncing enabled", "success", true);
}

async function recoverAuthSession() {
  await supabase.auth.signOut();
  localStorage.removeItem("pomodoro_sync_code");
  localStorage.removeItem("pomodoro_current_streak");
  statsState.sync_code_hash = null;
  unlockSyncInput();
  const user = await getSessionUser();
  statsState.id = user.id;
  await fetchOrCreateStatsRow(user.id);
  renderStats();
}

async function clearSyncCode() {
  if (statsState.sync_code_hash) {
    const { error } = await supabase
      .from("pomodoro_stats")
      .update({
        total_sessions: 0,
        today_sessions: 0,
        longest_streak: 0,
        last_session_date: null
      })
      .eq("sync_code_hash", statsState.sync_code_hash);

    if (error) {
      throw error;
    }
  }

  localStorage.removeItem("pomodoro_sync_code");
  localStorage.removeItem("pomodoro_current_streak");
  statsState.sync_code_hash = null;
  unlockSyncInput();
  setSyncStatusWithType("Local only", "success", true);
}

async function handleSyncSave() {
  const code = syncInput.value.trim().toUpperCase();
  if (!/^[A-Z]{6}$/.test(code)) {
    setSyncStatusWithType("Code must be 6 letters", "error", true);
    return;
  }
  try {
    await applySyncCode(code);
    syncPanel.classList.remove("open");
    syncPanel.setAttribute("aria-hidden", "true");
  } catch (error) {
    console.error("Failed to set sync code:", error);
    if (error?.message?.includes("sub claim") || error?.message?.includes("does not exist")) {
      try {
        await recoverAuthSession();
        await applySyncCode(code);
        syncPanel.classList.remove("open");
        syncPanel.setAttribute("aria-hidden", "true");
        return;
      } catch (retryError) {
        console.error("Sync retry failed:", retryError);
      }
    }
    setSyncStatusWithType("Sync failed", "error", true);
  }
}

async function handleSyncClear() {
  try {
    await clearSyncCode();
    syncInput.value = "";
    setSyncStatusWithType("Local only", "success", true);
    const user = await getSessionUser();
    statsState.id = user.id;
    await fetchOrCreateStatsRow(user.id);
    renderStats();
  } catch (error) {
    console.error("Failed to clear sync stats:", error);
    setSyncStatusWithType("Clear failed", "error", true);
  }
}

function setSyncStatus(message) {
  setSyncStatusWithType(message);
}

function setSyncStatusWithType(message, type = "", persist = false) {
  syncStatus.textContent = message;
  syncStatus.classList.remove("success", "error");
  if (type) {
    syncStatus.classList.add(type);
  }
  clearTimeout(setSyncStatus._timer);
  if (persist || !message) {
    return;
  }
  setSyncStatus._timer = setTimeout(() => {
    syncStatus.textContent = "";
    syncStatus.classList.remove("success", "error");
  }, 2500);
}

function lockSyncInput(code) {
  syncInput.value = code;
  syncInput.disabled = true;
  syncEdit.disabled = false;
}

function unlockSyncInput() {
  syncInput.disabled = false;
  syncEdit.disabled = true;
}

function handleSyncEdit(event) {
  event.preventDefault();
  if (syncInput.disabled) {
    unlockSyncInput();
  }
  syncInput.focus();
  setSyncStatusWithType("Edit mode", "", false);
}

async function initApp() {
  if (SUPABASE_URL.includes("YOUR_PROJECT_ID")) {
    console.warn("Supabase credentials not configured.");
  }

  syncEdit.disabled = true;
  try {
    const user = await getSessionUser();
    statsState.id = user.id;
    const savedSyncCode = localStorage.getItem("pomodoro_sync_code");
    if (savedSyncCode) {
      lockSyncInput(savedSyncCode);
      try {
        await applySyncCode(savedSyncCode);
      } catch (error) {
        console.error("Saved sync code failed:", error);
        await fetchOrCreateStatsRow(user.id);
        unlockSyncInput();
        syncInput.value = "";
        setSyncStatusWithType("Local only", "success", true);
      }
    } else {
      await fetchOrCreateStatsRow(user.id);
      syncInput.value = "";
      setSyncStatusWithType("Local only", "success", true);
    }
    renderStats();
  } catch (error) {
    console.error("Supabase initialization failed:", error);
  }

  const savedTheme = localStorage.getItem("pomodoro_theme") || "dark";
  applyTheme(savedTheme);
  setStartLabel();
  setStartState();
  updateStartEnabled();
  renderTimer();
  renderMode();
  wireEvents();
}

initApp();
