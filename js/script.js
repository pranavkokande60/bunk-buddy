(() => {
  "use strict";

  /* ========================================================================
     Constants & Storage Keys
     ======================================================================== */
  const STORAGE_KEYS = {
    SUBJECTS: "bunk_buddy_subjects_v1",
    THEME: "bunk_buddy_theme_v1",
    THRESHOLD: "bunk_buddy_threshold_v1",
    TIMETABLE: "bunk_buddy_timetable_v1"
  };

  const ALLOWED_THRESHOLDS = [65, 70, 75, 80, 85];
  const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const DAY_NAMES = {
    Mon: "Monday",
    Tue: "Tuesday",
    Wed: "Wednesday",
    Thu: "Thursday",
    Fri: "Friday",
    Sat: "Saturday"
  };
  const RING_RADIUS = 56;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

  /* ========================================================================
     Application State
     ======================================================================== */
  const state = {
    targetThreshold: 75,
    subjects: [],
    timetable: { Mon: [], Tue: [], Wed: [], Thu: [], Fri: [], Sat: [] },
    activeDay: "Mon",
    subjectsViewMode: "table",
    searchQuery: "",
    statusFilter: "all",
    sortBy: "recent",
    selectedSubjectId: null,
    pendingConfirmAction: null,
    lastCalcInput: null,
    simAttend: 0,
    simMiss: 0,
    cmdActiveIndex: 0
  };

  /* ========================================================================
     Core Attendance Math (Exact Parameterized Threshold Logic)
     ======================================================================== */
  function calculateAttendance(total, attended, threshold = state.targetThreshold) {
    if (!Number.isInteger(total) || total <= 0 || !Number.isInteger(attended) || attended < 0 || attended > total) {
      return null;
    }

    const percentage = (attended / total) * 100;
    const missed = total - attended;

    // Exact integer cross-multiplication against (threshold / 100)
    const lhs = attended * 100;
    const rhs = total * threshold;

    let statusKey;
    let statusLabel;
    let bunk = 0;
    let required = 0;
    let explanation = "";

    if (lhs > rhs) {
      statusKey = "safe";
      statusLabel = "Safe";
      bunk = Math.max(0, Math.floor((100 * attended - threshold * total) / threshold));
      if (bunk === 0) {
        explanation = `You are above ${threshold}%, but missing the next class would drop you below the minimum threshold.`;
      } else if (bunk === 1) {
        explanation = `You are in a safe zone and can miss 1 more class while staying at or above ${threshold}%.`;
      } else {
        explanation = `You are in a safe zone and can miss up to ${bunk} more classes while staying at or above ${threshold}%.`;
      }
    } else if (lhs === rhs) {
      statusKey = "warn";
      statusLabel = "At Threshold";
      bunk = 0;
      explanation = `You are exactly at the ${threshold}% minimum threshold. Attend the next class to maintain your standing.`;
    } else {
      statusKey = "crit";
      statusLabel = "Attendance Shortage";
      required = Math.max(0, Math.ceil((threshold * total - 100 * attended) / (100 - threshold)));
      if (required === 1) {
        explanation = `You are below ${threshold}%. Attend 1 more class consecutively to reach the ${threshold}% threshold.`;
      } else {
        explanation = `You are below ${threshold}%. Attend ${required} consecutive classes without missing to reach ${threshold}%.`;
      }
    }

    return {
      total,
      attended,
      missed,
      percentage,
      percentageFormatted: `${percentage.toFixed(2)}%`,
      statusKey,
      statusLabel,
      bunk,
      required,
      explanation
    };
  }

  /* ========================================================================
     Validation Helpers
     ======================================================================== */
  function parseWholeNumber(rawValue) {
    const trimmed = String(rawValue ?? "").trim();
    if (!trimmed) {
      return { valid: false, reason: "empty" };
    }
    if (!/^\d+$/.test(trimmed)) {
      return { valid: false, reason: "format" };
    }
    const num = Number(trimmed);
    if (!Number.isSafeInteger(num)) {
      return { valid: false, reason: "range" };
    }
    return { valid: true, value: num };
  }

  function validateClassCounts(totalRaw, attendedRaw) {
    const errors = { total: "", attended: "" };
    const totalParsed = parseWholeNumber(totalRaw);
    const attendedParsed = parseWholeNumber(attendedRaw);

    if (!totalParsed.valid) {
      errors.total =
        totalParsed.reason === "empty"
          ? "Please enter total classes held."
          : "Enter a valid whole number (0–9 digits only).";
    } else if (totalParsed.value <= 0) {
      errors.total = "Total classes must be greater than 0.";
    }

    if (!attendedParsed.valid) {
      errors.attended =
        attendedParsed.reason === "empty"
          ? "Please enter classes attended."
          : "Enter a valid whole number (0 or higher).";
    } else if (totalParsed.valid && totalParsed.value > 0 && attendedParsed.value > totalParsed.value) {
      errors.attended = "Attended classes cannot exceed total classes.";
    }

    const valid = !errors.total && !errors.attended;
    return {
      valid,
      errors,
      total: valid ? totalParsed.value : null,
      attended: valid ? attendedParsed.value : null
    };
  }

  function validateOptionalRemaining(rawValue) {
    const trimmed = String(rawValue ?? "").trim();
    if (!trimmed) {
      return { valid: true, value: null, error: "" };
    }
    const parsed = parseWholeNumber(trimmed);
    if (!parsed.valid) {
      return { valid: false, value: null, error: "Enter a valid whole number (0 or higher)." };
    }
    return { valid: true, value: parsed.value, error: "" };
  }

  function validateSubjectName(rawName) {
    const trimmed = String(rawName ?? "").trim();
    if (!trimmed) {
      return { valid: false, error: "Please enter a subject name.", value: "" };
    }
    if (trimmed.length > 60) {
      return { valid: false, error: "Subject name must be 60 characters or fewer.", value: trimmed };
    }
    return { valid: true, error: "", value: trimmed };
  }

  function setFieldError(inputEl, errorEl, message) {
    errorEl.textContent = message;
    inputEl.classList.toggle("is-invalid", Boolean(message));
  }

  /* ========================================================================
     Local Storage Persistence
     ======================================================================== */
  function generateId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return `sub_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }

  function normalizeHistory(rawHistory) {
    if (!Array.isArray(rawHistory)) return [];
    return rawHistory.filter((entry) => entry === "P" || entry === "A").slice(-10);
  }

  function isValidSubjectRecord(item) {
    return (
      item &&
      typeof item === "object" &&
      typeof item.id === "string" &&
      item.id.trim().length > 0 &&
      typeof item.name === "string" &&
      item.name.trim().length > 0 &&
      item.name.trim().length <= 60 &&
      Number.isInteger(item.total) &&
      item.total > 0 &&
      Number.isInteger(item.attended) &&
      item.attended >= 0 &&
      item.attended <= item.total
    );
  }

  function loadSubjects() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.SUBJECTS);
      if (!raw) {
        return { subjects: [], corrupted: false };
      }
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return { subjects: [], corrupted: true };
      }
      const valid = parsed.filter(isValidSubjectRecord).map((item) => ({
        id: item.id,
        name: item.name.trim(),
        total: item.total,
        attended: item.attended,
        history: normalizeHistory(item.history)
      }));
      return { subjects: valid, corrupted: valid.length !== parsed.length };
    } catch {
      return { subjects: [], corrupted: true };
    }
  }

  function saveSubjects() {
    try {
      localStorage.setItem(STORAGE_KEYS.SUBJECTS, JSON.stringify(state.subjects));
    } catch {
      showToast("Could not save data to browser storage.", "error");
    }
  }

  function loadTimetable() {
    const empty = { Mon: [], Tue: [], Wed: [], Thu: [], Fri: [], Sat: [] };
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.TIMETABLE);
      if (!raw) return empty;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return empty;
      const validIds = new Set(state.subjects.map((s) => s.id));
      WEEKDAYS.forEach((day) => {
        if (Array.isArray(parsed[day])) {
          empty[day] = parsed[day].filter((id) => typeof id === "string" && validIds.has(id));
        }
      });
      return empty;
    } catch {
      return empty;
    }
  }

  function saveTimetable() {
    try {
      localStorage.setItem(STORAGE_KEYS.TIMETABLE, JSON.stringify(state.timetable));
    } catch {
      // Ignore storage error
    }
  }

  /* ========================================================================
     UI Helpers: Ring, Animated Numbers, Toasts, Icons
     ======================================================================== */
  function refreshIcons() {
    if (window.lucide && typeof window.lucide.createIcons === "function") {
      window.lucide.createIcons();
    }
  }

  function updateRing(ringEl, percentage, statusKey) {
    ringEl.style.strokeDasharray = `${RING_CIRCUMFERENCE} ${RING_CIRCUMFERENCE}`;
    const clamped = Math.max(0, Math.min(100, percentage));
    const offset = RING_CIRCUMFERENCE - (clamped / 100) * RING_CIRCUMFERENCE;
    ringEl.style.strokeDashoffset = `${offset}`;
    ringEl.classList.remove("status-safe", "status-warn", "status-crit");
    ringEl.classList.add(`status-${statusKey}`);
  }

  function animatePercentageText(el, targetPct) {
    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) {
      el.textContent = `${targetPct.toFixed(2)}%`;
      return;
    }

    const startVal = parseFloat(el.dataset.currentPct || "0") || 0;
    const duration = 320;
    const startTime = performance.now();

    function step(now) {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = startVal + (targetPct - startVal) * eased;
      el.textContent = `${current.toFixed(2)}%`;
      if (progress < 1) {
        requestAnimationFrame(step);
      } else {
        el.textContent = `${targetPct.toFixed(2)}%`;
        el.dataset.currentPct = String(targetPct);
      }
    }

    requestAnimationFrame(step);
  }

  function showToast(message, type = "info", undoCallback = null) {
    const container = document.getElementById("toast-container");
    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;

    const textSpan = document.createElement("span");
    textSpan.textContent = message;
    toast.appendChild(textSpan);

    const timerId = setTimeout(() => toast.remove(), 3500);

    if (typeof undoCallback === "function") {
      const undoBtn = document.createElement("button");
      undoBtn.type = "button";
      undoBtn.className = "toast-undo-btn";
      undoBtn.textContent = "Undo";
      undoBtn.addEventListener("click", () => {
        clearTimeout(timerId);
        toast.remove();
        undoCallback();
      });
      toast.appendChild(undoBtn);
    }

    container.appendChild(toast);
  }

  function updateStatusBadge(badgeEl, statusKey, statusLabel) {
    badgeEl.textContent = statusLabel;
    badgeEl.classList.remove("status-safe", "status-warn", "status-crit");
    badgeEl.classList.add(`status-${statusKey}`);
  }

  /* ========================================================================
     Target Threshold Management
     ======================================================================== */
  function setThreshold(val) {
    if (!ALLOWED_THRESHOLDS.includes(val)) return;
    state.targetThreshold = val;
    document.getElementById("threshold-select").value = String(val);
    try {
      localStorage.setItem(STORAGE_KEYS.THRESHOLD, String(val));
    } catch {
      // Ignore storage error
    }
    applyThresholdToUI();
    if (state.lastCalcInput) {
      renderCalculatorResult(
        state.lastCalcInput.total,
        state.lastCalcInput.attended,
        state.lastCalcInput.remaining
      );
    }
    renderSubjectsList();
    renderTimetable();
    if (state.selectedSubjectId) {
      const sub = state.subjects.find((s) => s.id === state.selectedSubjectId);
      if (sub) renderSubjectDetail(sub);
    }
    showToast(`Target threshold updated to ${val}%.`, "info");
  }

  function initThreshold() {
    const select = document.getElementById("threshold-select");
    const saved = Number(localStorage.getItem(STORAGE_KEYS.THRESHOLD));
    if (ALLOWED_THRESHOLDS.includes(saved)) {
      state.targetThreshold = saved;
    }
    select.value = String(state.targetThreshold);
    applyThresholdToUI();

    select.addEventListener("change", () => {
      setThreshold(Number(select.value));
    });
  }

  function applyThresholdToUI() {
    const t = state.targetThreshold;
    document.querySelectorAll("[data-threshold-text]").forEach((el) => {
      el.textContent = String(t);
    });

    const critZone = document.getElementById("hero-scale-crit");
    const safeZone = document.getElementById("hero-scale-safe");
    const marker = document.getElementById("hero-scale-marker");
    if (critZone && safeZone && marker) {
      critZone.style.width = `${t}%`;
      safeZone.style.width = `${100 - t}%`;
      marker.style.left = `${t}%`;
    }

    const angle = t * 3.6;
    const calcTick = document.getElementById("calc-ring-tick-group");
    const detailTick = document.getElementById("detail-ring-tick-group");
    if (calcTick) calcTick.setAttribute("transform", `rotate(${angle} 70 70)`);
    if (detailTick) detailTick.setAttribute("transform", `rotate(${angle} 70 70)`);
  }

  /* ========================================================================
     Theme Toggle
     ======================================================================== */
  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme") || "dark";
    const next = current === "dark" ? "light" : "dark";
    applyTheme(next);
    try {
      localStorage.setItem(STORAGE_KEYS.THEME, next);
    } catch {
      // Ignore storage error
    }
  }

  function initTheme() {
    const toggleBtn = document.getElementById("theme-toggle");
    const saved = localStorage.getItem(STORAGE_KEYS.THEME);
    const initialTheme = saved === "light" || saved === "dark" ? saved : "dark";
    applyTheme(initialTheme);
    toggleBtn.addEventListener("click", toggleTheme);
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    const toggleBtn = document.getElementById("theme-toggle");
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (toggleBtn) {
      toggleBtn.setAttribute(
        "aria-label",
        theme === "dark" ? "Switch to light theme" : "Switch to dark theme"
      );
    }
    if (metaTheme) {
      metaTheme.setAttribute("content", theme === "dark" ? "#0b0f17" : "#f8fafc");
    }
  }

  /* ========================================================================
     Navigation & Mobile Menu
     ======================================================================== */
  function initNavigation() {
    const menuBtn = document.getElementById("mobile-menu-btn");
    const mobileNav = document.getElementById("mobile-nav");
    const mobileLinks = mobileNav.querySelectorAll("a");
    const navLinks = document.querySelectorAll("[data-nav]");

    function setMenuOpen(open) {
      menuBtn.setAttribute("aria-expanded", String(open));
      menuBtn.setAttribute("aria-label", open ? "Close navigation menu" : "Open navigation menu");
      mobileNav.hidden = !open;
    }

    menuBtn.addEventListener("click", () => {
      const isExpanded = menuBtn.getAttribute("aria-expanded") === "true";
      setMenuOpen(!isExpanded);
    });

    mobileLinks.forEach((link) => {
      link.addEventListener("click", () => setMenuOpen(false));
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && menuBtn.getAttribute("aria-expanded") === "true") {
        setMenuOpen(false);
        menuBtn.focus();
      }
      if (
        event.key === "/" &&
        !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)
      ) {
        const searchInput = document.getElementById("sub-search");
        if (searchInput && !document.getElementById("subjects-toolbar").hidden) {
          event.preventDefault();
          searchInput.focus();
        }
      }
    });

    const sections = ["overview", "calculator", "subjects", "timetable", "about"]
      .map((id) => document.getElementById(id))
      .filter(Boolean);

    if ("IntersectionObserver" in window && sections.length > 0) {
      const observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              const id = entry.target.id;
              navLinks.forEach((link) => {
                link.classList.toggle("active", link.dataset.nav === id);
              });
            }
          });
        },
        { rootMargin: "-35% 0px -55% 0px" }
      );
      sections.forEach((sec) => observer.observe(sec));
    }
  }

  /* ========================================================================
     Attendance Calculator, Semester Forecast & What-If Simulator
     ======================================================================== */
  function renderCalculatorResult(total, attended, remaining = null) {
    const emptyPanel = document.getElementById("calc-empty");
    const resultsPanel = document.getElementById("calc-results");
    const ringFill = document.getElementById("calc-ring-fill");
    const resPct = document.getElementById("res-percentage");
    const resBadge = document.getElementById("res-status-badge");
    const resExplanation = document.getElementById("res-explanation");
    const resAttended = document.getElementById("res-attended");
    const resMissed = document.getElementById("res-missed");
    const resBunk = document.getElementById("res-bunk");
    const resRecovery = document.getElementById("res-recovery");

    const result = calculateAttendance(total, attended);
    if (!result) return;

    emptyPanel.hidden = true;
    resultsPanel.hidden = false;

    updateRing(ringFill, result.percentage, result.statusKey);
    animatePercentageText(resPct, result.percentage);
    updateStatusBadge(resBadge, result.statusKey, result.statusLabel);
    resExplanation.textContent = result.explanation;

    resAttended.textContent = String(result.attended);
    resMissed.textContent = String(result.missed);
    resBunk.textContent = String(result.bunk);
    resRecovery.textContent = result.statusKey === "crit" ? String(result.required) : "0";

    renderSemesterForecast(total, attended, remaining);
    renderSimulator();
  }

  function renderSemesterForecast(total, attended, remaining) {
    const box = document.getElementById("semester-forecast-box");
    if (!Number.isInteger(remaining) || remaining <= 0) {
      box.hidden = true;
      return;
    }

    box.hidden = false;
    const t = state.targetThreshold;
    const finalTotal = total + remaining;
    const maxAttended = attended + remaining;
    const maxPct = (maxAttended / finalTotal) * 100;

    // Minimum total attended needed by end of semester: ceil(t/100 * finalTotal)
    const targetTotalAttended = Math.ceil((t * finalTotal) / 100);
    const mustAttend = Math.max(0, targetTotalAttended - attended);

    const badge = document.getElementById("forecast-badge");
    const maxEl = document.getElementById("forecast-max");
    const needEl = document.getElementById("forecast-need");
    const budgetEl = document.getElementById("forecast-budget");
    const noteEl = document.getElementById("forecast-note");

    maxEl.textContent = `${maxPct.toFixed(2)}%`;

    if (mustAttend > remaining) {
      updateStatusBadge(badge, "crit", "Target Unreachable");
      needEl.textContent = `${mustAttend} / ${remaining}`;
      budgetEl.textContent = "0";
      noteEl.textContent = `Even attending all ${remaining} remaining classes reaches ${maxPct.toFixed(2)}%, which is below ${t}%.`;
    } else {
      const budget = remaining - mustAttend;
      updateStatusBadge(badge, "safe", "Reachable");
      needEl.textContent = `${mustAttend} / ${remaining}`;
      budgetEl.textContent = `${budget} classes`;
      noteEl.textContent =
        budget === 0
          ? `You must attend all ${remaining} remaining classes to finish at ${t}%.`
          : `Attend at least ${mustAttend} of the next ${remaining} classes — you can skip up to ${budget} more this semester.`;
    }
  }

  function renderSimulator() {
    if (!state.lastCalcInput) return;
    const { total, attended } = state.lastCalcInput;
    const simTotal = total + state.simAttend + state.simMiss;
    const simAttended = attended + state.simAttend;

    document.getElementById("sim-attend-val").textContent = String(state.simAttend);
    document.getElementById("sim-miss-val").textContent = String(state.simMiss);

    const simCalc = calculateAttendance(simTotal, simAttended);
    const badge = document.getElementById("sim-projected-badge");
    const summary = document.getElementById("sim-summary");

    if (!simCalc) return;
    updateStatusBadge(badge, simCalc.statusKey, `${simCalc.percentageFormatted} · ${simCalc.statusLabel}`);

    if (state.simAttend === 0 && state.simMiss === 0) {
      summary.textContent = "Adjust upcoming attended or missed classes to preview your future standing.";
    } else {
      summary.textContent = `Projected: ${simAttended} / ${simTotal} classes (${simCalc.percentageFormatted}). ${simCalc.explanation}`;
    }
  }

  function initCalculator() {
    const form = document.getElementById("calc-form");
    const totalInput = document.getElementById("calc-total");
    const attendedInput = document.getElementById("calc-attended");
    const remainingInput = document.getElementById("calc-remaining");
    const totalError = document.getElementById("calc-total-error");
    const attendedError = document.getElementById("calc-attended-error");
    const remainingError = document.getElementById("calc-remaining-error");
    const resetBtn = document.getElementById("calc-reset-btn");
    const emptyPanel = document.getElementById("calc-empty");
    const resultsPanel = document.getElementById("calc-results");
    const resPct = document.getElementById("res-percentage");

    totalInput.addEventListener("input", () => setFieldError(totalInput, totalError, ""));
    attendedInput.addEventListener("input", () => setFieldError(attendedInput, attendedError, ""));
    remainingInput.addEventListener("input", () => setFieldError(remainingInput, remainingError, ""));

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const validation = validateClassCounts(totalInput.value, attendedInput.value);
      const remCheck = validateOptionalRemaining(remainingInput.value);

      setFieldError(totalInput, totalError, validation.errors.total);
      setFieldError(attendedInput, attendedError, validation.errors.attended);
      setFieldError(remainingInput, remainingError, remCheck.error);

      if (!validation.valid || !remCheck.valid) {
        state.lastCalcInput = null;
        resultsPanel.hidden = true;
        emptyPanel.hidden = false;
        if (validation.errors.total) totalInput.focus();
        else if (validation.errors.attended) attendedInput.focus();
        else remainingInput.focus();
        return;
      }

      state.lastCalcInput = {
        total: validation.total,
        attended: validation.attended,
        remaining: remCheck.value
      };
      state.simAttend = 0;
      state.simMiss = 0;
      renderCalculatorResult(validation.total, validation.attended, remCheck.value);
    });

    resetBtn.addEventListener("click", () => {
      form.reset();
      state.lastCalcInput = null;
      state.simAttend = 0;
      state.simMiss = 0;
      setFieldError(totalInput, totalError, "");
      setFieldError(attendedInput, attendedError, "");
      setFieldError(remainingInput, remainingError, "");
      resPct.dataset.currentPct = "0";
      resultsPanel.hidden = true;
      emptyPanel.hidden = false;
      totalInput.focus();
    });

    document.querySelectorAll(".stepper-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const kind = btn.dataset.sim;
        const delta = Number(btn.dataset.delta);
        if (kind === "attend") {
          state.simAttend = Math.max(0, Math.min(100, state.simAttend + delta));
        } else if (kind === "miss") {
          state.simMiss = Math.max(0, Math.min(100, state.simMiss + delta));
        }
        renderSimulator();
      });
    });

    document.getElementById("sim-reset-btn").addEventListener("click", () => {
      state.simAttend = 0;
      state.simMiss = 0;
      renderSimulator();
    });
  }

  /* ========================================================================
     Subjects Management (CRUD, Quick-Log, Chart, Sorting, Export/Import)
     ======================================================================== */
  function quickLogSubject(subjectId, type) {
    const sub = state.subjects.find((s) => s.id === subjectId);
    if (!sub) return;

    const prevSnapshot = {
      total: sub.total,
      attended: sub.attended,
      history: [...(sub.history || [])]
    };

    sub.total += 1;
    if (type === "P") {
      sub.attended += 1;
    }
    sub.history = [...(sub.history || []), type].slice(-10);

    saveSubjects();
    renderSubjectsList();
    renderTimetable();
    if (state.selectedSubjectId === subjectId) {
      renderSubjectDetail(sub);
    }

    const label = type === "P" ? "attended" : "missed";
    showToast(`Logged 1 ${label} class for "${sub.name}".`, type === "P" ? "success" : "info", () => {
      const target = state.subjects.find((s) => s.id === subjectId);
      if (!target) return;
      target.total = prevSnapshot.total;
      target.attended = prevSnapshot.attended;
      target.history = prevSnapshot.history;
      saveSubjects();
      renderSubjectsList();
      renderTimetable();
      if (state.selectedSubjectId === subjectId) {
        renderSubjectDetail(target);
      }
    });
  }

  function renderSubjectsSummary() {
    const sumTotal = document.getElementById("sum-total");
    const sumAbove = document.getElementById("sum-above");
    const sumBelow = document.getElementById("sum-below");
    const sumAggregate = document.getElementById("sum-aggregate");
    const clearAllBtn = document.getElementById("clear-all-btn");
    const exportBtn = document.getElementById("export-btn");
    const viewSwitch = document.getElementById("view-switch");

    const count = state.subjects.length;
    let meetingCount = 0;
    let belowCount = 0;
    let totalClassesAll = 0;
    let attendedClassesAll = 0;

    state.subjects.forEach((sub) => {
      totalClassesAll += sub.total;
      attendedClassesAll += sub.attended;
      if (sub.attended * 100 >= sub.total * state.targetThreshold) {
        meetingCount += 1;
      } else {
        belowCount += 1;
      }
    });

    sumTotal.textContent = String(count);
    sumAbove.textContent = String(meetingCount);
    sumBelow.textContent = String(belowCount);

    if (totalClassesAll > 0) {
      const aggPct = (attendedClassesAll / totalClassesAll) * 100;
      sumAggregate.textContent = `${aggPct.toFixed(2)}%`;
      sumAggregate.classList.remove("text-safe", "text-warn", "text-crit");
      if (attendedClassesAll * 100 > totalClassesAll * state.targetThreshold) {
        sumAggregate.classList.add("text-safe");
      } else if (attendedClassesAll * 100 === totalClassesAll * state.targetThreshold) {
        sumAggregate.classList.add("text-warn");
      } else {
        sumAggregate.classList.add("text-crit");
      }
    } else {
      sumAggregate.textContent = "--";
      sumAggregate.classList.remove("text-safe", "text-warn", "text-crit");
    }

    clearAllBtn.hidden = count === 0;
    exportBtn.hidden = count === 0;
    viewSwitch.hidden = count === 0;
  }

  function getFilteredAndSortedSubjects() {
    const query = state.searchQuery.trim().toLowerCase();
    const filtered = state.subjects.filter((sub) => {
      if (query && !sub.name.toLowerCase().includes(query)) {
        return false;
      }
      if (state.statusFilter === "all") return true;
      const calc = calculateAttendance(sub.total, sub.attended);
      if (!calc) return false;
      if (state.statusFilter === "safe") return calc.statusKey === "safe";
      if (state.statusFilter === "threshold") return calc.statusKey === "warn";
      if (state.statusFilter === "shortage") return calc.statusKey === "crit";
      return true;
    });

    if (state.sortBy === "pct-asc") {
      return [...filtered].sort((a, b) => a.attended / a.total - b.attended / b.total);
    }
    if (state.sortBy === "pct-desc") {
      return [...filtered].sort((a, b) => b.attended / b.total - a.attended / a.total);
    }
    if (state.sortBy === "name-asc") {
      return [...filtered].sort((a, b) => a.name.localeCompare(b.name));
    }
    return filtered;
  }

  function renderComparisonChart(subjects) {
    const barsWrap = document.getElementById("subjects-chart-bars");
    barsWrap.innerHTML = "";
    const fragment = document.createDocumentFragment();

    subjects.forEach((sub) => {
      const calc = calculateAttendance(sub.total, sub.attended);
      if (!calc) return;

      const row = document.createElement("div");
      row.className = "chart-row";

      const labelBtn = document.createElement("button");
      labelBtn.type = "button";
      labelBtn.className = "subject-name-btn chart-row-label";
      labelBtn.textContent = sub.name;
      labelBtn.addEventListener("click", () => openSubjectDetail(sub.id));

      const track = document.createElement("div");
      track.className = "chart-track";

      const fill = document.createElement("div");
      fill.className = `chart-fill status-${calc.statusKey}`;
      fill.style.width = `${Math.min(100, calc.percentage)}%`;

      const thresholdLine = document.createElement("div");
      thresholdLine.className = "chart-threshold-line";
      thresholdLine.style.left = `${state.targetThreshold}%`;

      track.append(fill, thresholdLine);

      const val = document.createElement("span");
      val.className = "mono-cell";
      val.textContent = calc.percentageFormatted;

      row.append(labelBtn, track, val);
      fragment.appendChild(row);
    });

    barsWrap.appendChild(fragment);
  }

  function renderSubjectsList() {
    renderSubjectsSummary();

    const toolbar = document.getElementById("subjects-toolbar");
    const emptyEl = document.getElementById("subjects-empty");
    const noMatchEl = document.getElementById("subjects-no-match");
    const tableWrap = document.getElementById("subjects-table-wrap");
    const chartWrap = document.getElementById("subjects-chart-wrap");
    const tbody = document.getElementById("subjects-tbody");

    const hasSubjects = state.subjects.length > 0;
    toolbar.hidden = !hasSubjects;

    if (!hasSubjects) {
      emptyEl.hidden = false;
      noMatchEl.hidden = true;
      tableWrap.hidden = true;
      chartWrap.hidden = true;
      tbody.innerHTML = "";
      return;
    }

    emptyEl.hidden = true;
    const filtered = getFilteredAndSortedSubjects();

    if (filtered.length === 0) {
      noMatchEl.hidden = false;
      tableWrap.hidden = true;
      chartWrap.hidden = true;
      tbody.innerHTML = "";
      return;
    }

    noMatchEl.hidden = true;

    if (state.subjectsViewMode === "chart") {
      tableWrap.hidden = true;
      chartWrap.hidden = false;
      renderComparisonChart(filtered);
      return;
    }

    chartWrap.hidden = true;
    tableWrap.hidden = false;
    tbody.innerHTML = "";

    const fragment = document.createDocumentFragment();

    filtered.forEach((sub) => {
      const calc = calculateAttendance(sub.total, sub.attended);
      if (!calc) return;

      const tr = document.createElement("tr");

      const tdName = document.createElement("td");
      tdName.className = "cell-subject";
      tdName.setAttribute("data-label", "Subject");
      const nameBtn = document.createElement("button");
      nameBtn.type = "button";
      nameBtn.className = "subject-name-btn";
      nameBtn.textContent = sub.name;
      nameBtn.addEventListener("click", () => openSubjectDetail(sub.id));
      tdName.appendChild(nameBtn);

      const tdClasses = document.createElement("td");
      tdClasses.className = "mono-cell";
      tdClasses.setAttribute("data-label", "Classes");
      tdClasses.textContent = `${sub.attended} / ${sub.total}`;

      const tdPct = document.createElement("td");
      tdPct.setAttribute("data-label", "Attendance");
      const progWrap = document.createElement("div");
      progWrap.className = "mini-progress-wrap";

      const bar = document.createElement("div");
      bar.className = "mini-progress-bar";
      const fill = document.createElement("div");
      fill.className = `mini-progress-fill status-${calc.statusKey}`;
      fill.style.width = `${Math.min(100, calc.percentage)}%`;
      bar.appendChild(fill);

      const pctText = document.createElement("span");
      pctText.className = "mono-cell";
      pctText.textContent = calc.percentageFormatted;

      progWrap.append(bar, pctText);
      tdPct.appendChild(progWrap);

      const tdStatus = document.createElement("td");
      tdStatus.setAttribute("data-label", "Status");
      const badge = document.createElement("span");
      badge.className = `status-badge status-${calc.statusKey}`;
      badge.textContent = calc.statusLabel;
      tdStatus.appendChild(badge);

      const tdPlan = document.createElement("td");
      tdPlan.className = "mono-cell";
      tdPlan.setAttribute("data-label", "Allowance / Recovery");
      if (calc.statusKey === "crit") {
        tdPlan.textContent = `Attend ${calc.required}`;
        tdPlan.classList.add("text-crit");
      } else if (calc.bunk > 0) {
        tdPlan.textContent = `Can miss ${calc.bunk}`;
        tdPlan.classList.add("text-safe");
      } else {
        tdPlan.textContent = "0 bunks left";
        tdPlan.classList.add("text-warn");
      }

      const tdActions = document.createElement("td");
      tdActions.className = "col-actions";
      tdActions.setAttribute("data-label", "Actions");
      const actionsWrap = document.createElement("div");
      actionsWrap.className = "row-actions";

      const presentBtn = document.createElement("button");
      presentBtn.type = "button";
      presentBtn.className = "quick-pill-btn present";
      presentBtn.textContent = "+P";
      presentBtn.title = `Log attended class for ${sub.name}`;
      presentBtn.setAttribute("aria-label", `Log 1 attended class for ${sub.name}`);
      presentBtn.addEventListener("click", () => quickLogSubject(sub.id, "P"));

      const absentBtn = document.createElement("button");
      absentBtn.type = "button";
      absentBtn.className = "quick-pill-btn absent";
      absentBtn.textContent = "+A";
      absentBtn.title = `Log missed class for ${sub.name}`;
      absentBtn.setAttribute("aria-label", `Log 1 missed class for ${sub.name}`);
      absentBtn.addEventListener("click", () => quickLogSubject(sub.id, "A"));

      const viewBtn = createActionIconBtn("eye", `View details for ${sub.name}`, () => openSubjectDetail(sub.id));
      const editBtn = createActionIconBtn("pencil", `Edit ${sub.name}`, () => openEditModal(sub.id));
      const delBtn = createActionIconBtn("trash-2", `Delete ${sub.name}`, () => requestDeleteSubject(sub.id), true);

      actionsWrap.append(presentBtn, absentBtn, viewBtn, editBtn, delBtn);
      tdActions.appendChild(actionsWrap);

      tr.append(tdName, tdClasses, tdPct, tdStatus, tdPlan, tdActions);
      fragment.appendChild(tr);
    });

    tbody.appendChild(fragment);
    refreshIcons();
  }

  function createActionIconBtn(iconName, ariaLabel, onClick, isDanger = false) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = isDanger ? "action-icon-btn danger" : "action-icon-btn";
    btn.setAttribute("aria-label", ariaLabel);
    btn.title = ariaLabel;
    const icon = document.createElement("i");
    icon.setAttribute("data-lucide", iconName);
    icon.setAttribute("aria-hidden", "true");
    btn.appendChild(icon);
    btn.addEventListener("click", onClick);
    return btn;
  }

  /* ========================================================================
     Weekly Timetable & Daily Skip-Impact Planner
     ======================================================================== */
  function pruneTimetable() {
    const validIds = new Set(state.subjects.map((s) => s.id));
    WEEKDAYS.forEach((day) => {
      state.timetable[day] = (state.timetable[day] || []).filter((id) => validIds.has(id));
    });
    saveTimetable();
  }

  function renderTimetable() {
    const select = document.getElementById("tt-subject-select");
    const emptyEl = document.getElementById("timetable-empty");
    const emptyDaySpan = document.getElementById("tt-empty-day");
    const listEl = document.getElementById("timetable-list");

    // Populate dropdown with current subjects
    const prevVal = select.value;
    select.innerHTML = '<option value="">Select subject to schedule...</option>';
    state.subjects.forEach((sub) => {
      const opt = document.createElement("option");
      opt.value = sub.id;
      opt.textContent = sub.name;
      select.appendChild(opt);
    });
    if (prevVal && state.subjects.some((s) => s.id === prevVal)) {
      select.value = prevVal;
    }

    const day = state.activeDay;
    emptyDaySpan.textContent = DAY_NAMES[day];
    const slotIds = state.timetable[day] || [];

    if (slotIds.length === 0) {
      emptyEl.hidden = false;
      listEl.hidden = true;
      listEl.innerHTML = "";
      return;
    }

    emptyEl.hidden = true;
    listEl.hidden = false;
    listEl.innerHTML = "";

    const fragment = document.createDocumentFragment();
    slotIds.forEach((subId, index) => {
      const sub = state.subjects.find((s) => s.id === subId);
      if (!sub) return;

      const currentCalc = calculateAttendance(sub.total, sub.attended);
      const ifSkipCalc = calculateAttendance(sub.total + 1, sub.attended);
      if (!currentCalc || !ifSkipCalc) return;

      const row = document.createElement("div");
      row.className = "tt-row";

      const info = document.createElement("div");
      info.className = "tt-info";
      const title = document.createElement("span");
      title.className = "tt-name";
      title.textContent = `${sub.name} (${currentCalc.percentageFormatted})`;

      const impact = document.createElement("span");
      impact.className = "tt-impact";
      const dropText = `If skipped today: ${ifSkipCalc.percentageFormatted} (${ifSkipCalc.statusLabel})`;
      impact.textContent = dropText;

      info.append(title, impact);

      const actions = document.createElement("div");
      actions.className = "tt-actions";

      const presentBtn = document.createElement("button");
      presentBtn.type = "button";
      presentBtn.className = "quick-pill-btn present";
      presentBtn.textContent = "+P";
      presentBtn.title = `Log attended class for ${sub.name}`;
      presentBtn.addEventListener("click", () => quickLogSubject(sub.id, "P"));

      const absentBtn = document.createElement("button");
      absentBtn.type = "button";
      absentBtn.className = "quick-pill-btn absent";
      absentBtn.textContent = "+A";
      absentBtn.title = `Log missed class for ${sub.name}`;
      absentBtn.addEventListener("click", () => quickLogSubject(sub.id, "A"));

      const removeBtn = createActionIconBtn("x", `Remove ${sub.name} from ${DAY_NAMES[day]}`, () => {
        state.timetable[day].splice(index, 1);
        saveTimetable();
        renderTimetable();
      });

      actions.append(presentBtn, absentBtn, removeBtn);
      row.append(info, actions);
      fragment.appendChild(row);
    });

    listEl.appendChild(fragment);
    refreshIcons();
  }

  function initTimetable() {
    const jsDay = new Date().getDay(); // 0=Sun..6=Sat
    state.activeDay = jsDay >= 1 && jsDay <= 6 ? WEEKDAYS[jsDay - 1] : "Mon";

    const tabs = document.querySelectorAll(".day-tab");
    tabs.forEach((tab) => {
      const isActive = tab.dataset.day === state.activeDay;
      tab.classList.toggle("active", isActive);
      tab.setAttribute("aria-selected", String(isActive));

      tab.addEventListener("click", () => {
        state.activeDay = tab.dataset.day;
        tabs.forEach((t) => {
          const active = t === tab;
          t.classList.toggle("active", active);
          t.setAttribute("aria-selected", String(active));
        });
        renderTimetable();
      });
    });

    document.getElementById("timetable-add-form").addEventListener("submit", (event) => {
      event.preventDefault();
      const select = document.getElementById("tt-subject-select");
      const subId = select.value;
      if (!subId) {
        showToast("Select a subject to add to the timetable.", "info");
        return;
      }
      state.timetable[state.activeDay].push(subId);
      saveTimetable();
      renderTimetable();
      showToast(`Scheduled class on ${DAY_NAMES[state.activeDay]}.`, "success");
    });

    state.timetable = loadTimetable();
    renderTimetable();
  }

  /* ========================================================================
     Sample Semester Loader
     ======================================================================== */
  function loadSampleSemester() {
    const sample = [
      { id: generateId(), name: "Data Structures", total: 36, attended: 31, history: ["P", "P", "A", "P"] },
      { id: generateId(), name: "Operating Systems", total: 28, attended: 21, history: ["P", "A", "P"] },
      { id: generateId(), name: "Database Systems", total: 32, attended: 22, history: ["A", "P", "A"] },
      { id: generateId(), name: "Discrete Mathematics", total: 24, attended: 20, history: ["P", "P"] },
      { id: generateId(), name: "Computer Networks", total: 26, attended: 18, history: ["A", "A", "P"] }
    ];
    state.subjects = sample;
    state.timetable = {
      Mon: [sample[0].id, sample[2].id],
      Tue: [sample[1].id, sample[3].id],
      Wed: [sample[0].id, sample[4].id],
      Thu: [sample[2].id, sample[1].id],
      Fri: [sample[3].id, sample[4].id],
      Sat: [sample[0].id]
    };
    saveSubjects();
    saveTimetable();
    renderSubjectsList();
    renderTimetable();
    showToast("Loaded sample semester with 5 subjects and timetable.", "success");
  }

  /* ========================================================================
     Subject Detail View
     ======================================================================== */
  function openSubjectDetail(subjectId) {
    const subject = state.subjects.find((s) => s.id === subjectId);
    if (!subject) return;

    state.selectedSubjectId = subjectId;
    document.getElementById("subjects-list-view").hidden = true;
    document.getElementById("subject-detail-view").hidden = false;
    renderSubjectDetail(subject);
  }

  function closeSubjectDetail() {
    state.selectedSubjectId = null;
    document.getElementById("subject-detail-view").hidden = true;
    document.getElementById("subjects-list-view").hidden = false;
  }

  function renderSubjectDetail(subject) {
    const calc = calculateAttendance(subject.total, subject.attended);
    if (!calc) return;

    document.getElementById("detail-name").textContent = subject.name;
    document.getElementById("detail-percentage").textContent = calc.percentageFormatted;
    updateRing(document.getElementById("detail-ring-fill"), calc.percentage, calc.statusKey);
    updateStatusBadge(document.getElementById("detail-status-badge"), calc.statusKey, calc.statusLabel);
    document.getElementById("detail-explanation").textContent = calc.explanation;

    document.getElementById("detail-total").textContent = String(calc.total);
    document.getElementById("detail-attended").textContent = String(calc.attended);
    document.getElementById("detail-missed").textContent = String(calc.missed);
    document.getElementById("detail-bunk").textContent = String(calc.bunk);
    document.getElementById("detail-recovery").textContent = calc.statusKey === "crit" ? String(calc.required) : "0";

    const historyWrap = document.getElementById("detail-history-wrap");
    const historyList = document.getElementById("detail-history-list");
    const history = subject.history || [];
    if (history.length > 0) {
      historyWrap.hidden = false;
      historyList.innerHTML = "";
      history.forEach((entry) => {
        const chip = document.createElement("span");
        chip.className = `history-chip ${entry === "P" ? "attended" : "missed"}`;
        chip.textContent = entry === "P" ? "Present" : "Absent";
        historyList.appendChild(chip);
      });
    } else {
      historyWrap.hidden = true;
      historyList.innerHTML = "";
    }
  }

  /* ========================================================================
     Command Palette (Ctrl+K / Cmd+K)
     ======================================================================== */
  function getCommands() {
    const cmds = [
      { label: "Go to Attendance Calculator", meta: "Section", run: () => location.assign("#calculator") },
      { label: "Go to My Subjects", meta: "Section", run: () => location.assign("#subjects") },
      { label: "Go to Weekly Timetable", meta: "Section", run: () => location.assign("#timetable") },
      { label: "Toggle Light / Dark Theme", meta: "Appearance", run: toggleTheme },
      { label: "Set Target Threshold: 75%", meta: "Target", run: () => setThreshold(75) },
      { label: "Set Target Threshold: 80%", meta: "Target", run: () => setThreshold(80) }
    ];

    if (state.subjects.length > 0) {
      cmds.push({ label: "Export Subjects Backup (JSON)", meta: "Action", run: exportSubjectsBackup });
      state.subjects.forEach((sub) => {
        const calc = calculateAttendance(sub.total, sub.attended);
        cmds.push({
          label: `Open Subject: ${sub.name}`,
          meta: calc ? calc.percentageFormatted : "",
          run: () => {
            location.assign("#subjects");
            openSubjectDetail(sub.id);
          }
        });
      });
    } else {
      cmds.push({ label: "Load Sample Semester", meta: "Demo", run: loadSampleSemester });
    }
    return cmds;
  }

  function initCommandPalette() {
    const modal = document.getElementById("cmd-modal");
    const input = document.getElementById("cmd-input");
    const list = document.getElementById("cmd-list");
    const openBtn = document.getElementById("cmd-open-btn");

    function renderCommands() {
      const q = input.value.trim().toLowerCase();
      const filtered = getCommands().filter((c) => c.label.toLowerCase().includes(q));
      state.cmdActiveIndex = Math.min(state.cmdActiveIndex, Math.max(0, filtered.length - 1));
      list.innerHTML = "";

      if (filtered.length === 0) {
        const li = document.createElement("li");
        li.className = "cmd-item";
        li.textContent = "No matching commands";
        list.appendChild(li);
        return;
      }

      filtered.forEach((cmd, idx) => {
        const li = document.createElement("li");
        li.className = `cmd-item ${idx === state.cmdActiveIndex ? "active" : ""}`;
        li.setAttribute("role", "option");
        const label = document.createElement("span");
        label.textContent = cmd.label;
        const meta = document.createElement("span");
        meta.className = "cmd-item-meta";
        meta.textContent = cmd.meta;
        li.append(label, meta);
        li.addEventListener("click", () => {
          closePalette();
          cmd.run();
        });
        list.appendChild(li);
      });
    }

    function openPalette() {
      modal.hidden = false;
      input.value = "";
      state.cmdActiveIndex = 0;
      renderCommands();
      input.focus();
    }

    function closePalette() {
      modal.hidden = true;
    }

    openBtn.addEventListener("click", openPalette);
    modal.addEventListener("click", (event) => {
      if (event.target === modal) closePalette();
    });
    input.addEventListener("input", () => {
      state.cmdActiveIndex = 0;
      renderCommands();
    });

    input.addEventListener("keydown", (event) => {
      const q = input.value.trim().toLowerCase();
      const filtered = getCommands().filter((c) => c.label.toLowerCase().includes(q));
      if (event.key === "ArrowDown") {
        event.preventDefault();
        state.cmdActiveIndex = (state.cmdActiveIndex + 1) % Math.max(1, filtered.length);
        renderCommands();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        state.cmdActiveIndex =
          (state.cmdActiveIndex - 1 + Math.max(1, filtered.length)) % Math.max(1, filtered.length);
        renderCommands();
      } else if (event.key === "Enter" && filtered[state.cmdActiveIndex]) {
        event.preventDefault();
        const chosen = filtered[state.cmdActiveIndex];
        closePalette();
        chosen.run();
      }
    });

    document.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (modal.hidden) openPalette();
        else closePalette();
      } else if (event.key === "Escape" && !modal.hidden) {
        closePalette();
      }
    });
  }

  /* ========================================================================
     Export / Import JSON Backup
     ======================================================================== */
  function exportSubjectsBackup() {
    if (state.subjects.length === 0) return;
    const payload = {
      app: "BUNK BUDDY",
      version: 1,
      exportedAt: new Date().toISOString(),
      targetThreshold: state.targetThreshold,
      subjects: state.subjects,
      timetable: state.timetable
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `bunk-buddy-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast("Exported backup JSON.", "success");
  }

  function handleImportFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const rawList = Array.isArray(parsed) ? parsed : parsed?.subjects;
        if (!Array.isArray(rawList)) {
          showToast("Invalid backup file format.", "error");
          return;
        }
        const validSubjects = rawList.filter(isValidSubjectRecord).map((item) => ({
          id: item.id,
          name: item.name.trim(),
          total: item.total,
          attended: item.attended,
          history: normalizeHistory(item.history)
        }));
        if (validSubjects.length === 0) {
          showToast("No valid subjects found in backup file.", "error");
          return;
        }
        state.subjects = validSubjects;
        saveSubjects();
        pruneTimetable();
        closeSubjectDetail();
        renderSubjectsList();
        renderTimetable();
        showToast(`Imported ${validSubjects.length} subject(s).`, "success");
      } catch {
        showToast("Could not read JSON backup file.", "error");
      }
    };
    reader.readAsText(file);
  }

  /* ========================================================================
     Modals: Edit Subject & Confirmation
     ======================================================================== */
  function openEditModal(subjectId) {
    const subject = state.subjects.find((s) => s.id === subjectId);
    if (!subject) return;

    document.getElementById("edit-sub-id").value = subject.id;
    const nameInput = document.getElementById("edit-sub-name");
    const totalInput = document.getElementById("edit-sub-total");
    const attendedInput = document.getElementById("edit-sub-attended");

    nameInput.value = subject.name;
    totalInput.value = String(subject.total);
    attendedInput.value = String(subject.attended);

    setFieldError(nameInput, document.getElementById("edit-sub-name-error"), "");
    setFieldError(totalInput, document.getElementById("edit-sub-total-error"), "");
    setFieldError(attendedInput, document.getElementById("edit-sub-attended-error"), "");

    const modal = document.getElementById("edit-modal");
    modal.hidden = false;
    nameInput.focus();
  }

  function closeEditModal() {
    document.getElementById("edit-modal").hidden = true;
  }

  function openConfirmModal(title, message, onConfirm) {
    document.getElementById("confirm-modal-title").textContent = title;
    document.getElementById("confirm-modal-message").textContent = message;
    state.pendingConfirmAction = onConfirm;
    const modal = document.getElementById("confirm-modal");
    modal.hidden = false;
    document.getElementById("confirm-ok-btn").focus();
  }

  function closeConfirmModal() {
    state.pendingConfirmAction = null;
    document.getElementById("confirm-modal").hidden = true;
  }

  function requestDeleteSubject(subjectId) {
    const subject = state.subjects.find((s) => s.id === subjectId);
    if (!subject) return;

    openConfirmModal(
      "Delete Subject",
      `Are you sure you want to delete "${subject.name}"? This action cannot be undone.`,
      () => {
        state.subjects = state.subjects.filter((s) => s.id !== subjectId);
        saveSubjects();
        pruneTimetable();
        if (state.selectedSubjectId === subjectId) {
          closeSubjectDetail();
        }
        renderSubjectsList();
        renderTimetable();
        showToast(`Deleted "${subject.name}".`, "info");
      }
    );
  }

  /* ========================================================================
     Initialize Subjects Section & Event Listeners
     ======================================================================== */
  function initSubjects() {
    const form = document.getElementById("subject-form");
    const nameInput = document.getElementById("sub-name");
    const totalInput = document.getElementById("sub-total");
    const attendedInput = document.getElementById("sub-attended");

    const nameError = document.getElementById("sub-name-error");
    const totalError = document.getElementById("sub-total-error");
    const attendedError = document.getElementById("sub-attended-error");

    nameInput.addEventListener("input", () => setFieldError(nameInput, nameError, ""));
    totalInput.addEventListener("input", () => setFieldError(totalInput, totalError, ""));
    attendedInput.addEventListener("input", () => setFieldError(attendedInput, attendedError, ""));

    form.addEventListener("submit", (event) => {
      event.preventDefault();

      const nameCheck = validateSubjectName(nameInput.value);
      const countCheck = validateClassCounts(totalInput.value, attendedInput.value);

      setFieldError(nameInput, nameError, nameCheck.error);
      setFieldError(totalInput, totalError, countCheck.errors.total);
      setFieldError(attendedInput, attendedError, countCheck.errors.attended);

      if (!nameCheck.valid || !countCheck.valid) {
        if (!nameCheck.valid) nameInput.focus();
        else if (countCheck.errors.total) totalInput.focus();
        else attendedInput.focus();
        return;
      }

      const newSubject = {
        id: generateId(),
        name: nameCheck.value,
        total: countCheck.total,
        attended: countCheck.attended,
        history: []
      };

      state.subjects.unshift(newSubject);
      saveSubjects();
      renderSubjectsList();
      renderTimetable();
      form.reset();
      showToast(`Added "${newSubject.name}".`, "success");
    });

    // View mode switch (Table / Comparison)
    const segBtns = document.querySelectorAll(".seg-btn");
    segBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        state.subjectsViewMode = btn.dataset.view || "table";
        segBtns.forEach((b) => b.classList.toggle("active", b === btn));
        renderSubjectsList();
      });
    });

    // Sample semester button
    document.getElementById("load-sample-btn").addEventListener("click", loadSampleSemester);

    // Search, Filter & Sort
    document.getElementById("sub-search").addEventListener("input", (event) => {
      state.searchQuery = event.target.value;
      renderSubjectsList();
    });

    const filterBtns = document.querySelectorAll(".filter-btn");
    filterBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        state.statusFilter = btn.dataset.filter || "all";
        filterBtns.forEach((b) => b.classList.toggle("active", b === btn));
        renderSubjectsList();
      });
    });

    document.getElementById("sub-sort").addEventListener("change", (event) => {
      state.sortBy = event.target.value;
      renderSubjectsList();
    });

    // Export / Import
    document.getElementById("export-btn").addEventListener("click", exportSubjectsBackup);
    const importInput = document.getElementById("import-file-input");
    document.getElementById("import-btn").addEventListener("click", () => importInput.click());
    importInput.addEventListener("change", (event) => {
      const file = event.target.files?.[0];
      handleImportFile(file);
      importInput.value = "";
    });

    // Clear all data
    document.getElementById("clear-all-btn").addEventListener("click", () => {
      openConfirmModal(
        "Clear All Subjects",
        "This will permanently remove all saved subjects and timetable slots from your browser storage.",
        () => {
          state.subjects = [];
          state.timetable = { Mon: [], Tue: [], Wed: [], Thu: [], Fri: [], Sat: [] };
          saveSubjects();
          saveTimetable();
          closeSubjectDetail();
          renderSubjectsList();
          renderTimetable();
          showToast("All subject data cleared.", "info");
        }
      );
    });

    // Detail view controls
    document.getElementById("detail-back-btn").addEventListener("click", closeSubjectDetail);
    document.getElementById("detail-edit-btn").addEventListener("click", () => {
      if (state.selectedSubjectId) openEditModal(state.selectedSubjectId);
    });
    document.getElementById("detail-delete-btn").addEventListener("click", () => {
      if (state.selectedSubjectId) requestDeleteSubject(state.selectedSubjectId);
    });

    document.getElementById("detail-mark-attended").addEventListener("click", () => {
      if (state.selectedSubjectId) quickLogSubject(state.selectedSubjectId, "P");
    });

    document.getElementById("detail-mark-missed").addEventListener("click", () => {
      if (state.selectedSubjectId) quickLogSubject(state.selectedSubjectId, "A");
    });

    // Edit modal
    const editModal = document.getElementById("edit-modal");
    const editForm = document.getElementById("edit-form");
    const editName = document.getElementById("edit-sub-name");
    const editTotal = document.getElementById("edit-sub-total");
    const editAttended = document.getElementById("edit-sub-attended");

    document.getElementById("edit-modal-close").addEventListener("click", closeEditModal);
    document.getElementById("edit-cancel-btn").addEventListener("click", closeEditModal);
    editModal.addEventListener("click", (event) => {
      if (event.target === editModal) closeEditModal();
    });

    editForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const id = document.getElementById("edit-sub-id").value;
      const nameCheck = validateSubjectName(editName.value);
      const countCheck = validateClassCounts(editTotal.value, editAttended.value);

      setFieldError(editName, document.getElementById("edit-sub-name-error"), nameCheck.error);
      setFieldError(editTotal, document.getElementById("edit-sub-total-error"), countCheck.errors.total);
      setFieldError(editAttended, document.getElementById("edit-sub-attended-error"), countCheck.errors.attended);

      if (!nameCheck.valid || !countCheck.valid) return;

      const idx = state.subjects.findIndex((s) => s.id === id);
      if (idx === -1) return;

      state.subjects[idx] = {
        ...state.subjects[idx],
        id,
        name: nameCheck.value,
        total: countCheck.total,
        attended: countCheck.attended
      };

      saveSubjects();
      renderSubjectsList();
      renderTimetable();
      if (state.selectedSubjectId === id) {
        renderSubjectDetail(state.subjects[idx]);
      }
      closeEditModal();
      showToast(`Updated "${nameCheck.value}".`, "success");
    });

    // Confirm modal
    const confirmModal = document.getElementById("confirm-modal");
    document.getElementById("confirm-modal-close").addEventListener("click", closeConfirmModal);
    document.getElementById("confirm-cancel-btn").addEventListener("click", closeConfirmModal);
    confirmModal.addEventListener("click", (event) => {
      if (event.target === confirmModal) closeConfirmModal();
    });
    document.getElementById("confirm-ok-btn").addEventListener("click", () => {
      if (typeof state.pendingConfirmAction === "function") {
        state.pendingConfirmAction();
      }
      closeConfirmModal();
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        if (!editModal.hidden) closeEditModal();
        if (!confirmModal.hidden) closeConfirmModal();
      }
    });

    const loaded = loadSubjects();
    state.subjects = loaded.subjects;
    if (loaded.corrupted) {
      saveSubjects();
      showToast("Recovered from corrupted storage entries.", "info");
    }
    renderSubjectsList();
  }

  /* ========================================================================
     Bootstrap
     ======================================================================== */
  document.addEventListener("DOMContentLoaded", () => {
    initTheme();
    initThreshold();
    initNavigation();
    initCalculator();
    initSubjects();
    initTimetable();
    initCommandPalette();
    refreshIcons();
  });
})();
