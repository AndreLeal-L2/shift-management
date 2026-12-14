import { initializePreferences, translate as t } from "./frontend/locale.mjs";
import { renderCalendar, shiftTable, showPublishedSchedules } from "./frontend/planning.mjs";
import { calendarBlocks, generateWeeklySchedule, scheduleConflicts, weekMonday } from "./shared/scheduling.mjs";
import { apiFetch as sessionFetch, demoMode, fetchSession } from "./frontend/session.mjs";

const weekDays = [
  { key: "seg", label: "Segunda", sales: 0 },
  { key: "ter", label: "Terça", sales: 0 },
  { key: "qua", label: "Quarta", sales: 0 },
  { key: "qui", label: "Quinta", sales: 0 },
  { key: "sex", label: "Sexta", sales: 0 },
  { key: "sab", label: "Sábado", sales: 0 },
  { key: "dom", label: "Domingo", sales: 0 },
];

let employees = [];
let salesHistory = [];
let currentSchedule = null;
const assignedHours = new Map();
let activeEstablishment = null;
let establishments = [];
let calendarExceptions = [];
const LOCAL_EMPLOYEES_KEY = "rellenoShiftsEmployees";
const LOCAL_SALES_KEY = "rellenoShiftsSalesHistory";
const LOCAL_MIGRATION_KEY = "rellenoShiftsRemoteMigrationDone";
const MIN_ASSIGNABLE_HOURS = 0.5;
const memoryStore = {};

// State for active page, view mode and selected day
let currentViewMode = window.innerWidth <= 760 ? "daily" : "weekly";
let selectedDayKey = "seg";

const iconFallbacks = {
  "alert-triangle": "!",
  "bar-chart-3": "▥",
  "calendar-days": "▦",
  "chart-no-axes-combined": "↗",
  "check-circle-2": "✓",
  "clock": "◷",
  euro: "€",
  history: "↺",
  "log-in": "↪",
  "log-out": "↩",
  pencil: "✎",
  percent: "%",
  save: "▣",
  "sliders-horizontal": "☷",
  "trash-2": "⌫",
  "user-minus": "−",
  "user-plus": "+",
  users: "◌",
  "wand-sparkles": "✦",
  x: "×",
};

window.lucide = window.lucide || {
  createIcons() {
    document.querySelectorAll("i[data-lucide]").forEach((icon) => {
      if (!icon.textContent) {
        icon.textContent = iconFallbacks[icon.dataset.lucide] || "";
      }
    });
  },
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function apiFetch(endpoint, options) {
  return sessionFetch(endpoint, options, activeEstablishment?.id);
}

function showSession(session) {
  establishments = session?.establishments || [];
  const previous = activeEstablishment?.id;
  activeEstablishment = establishments.find(({ id }) => id === previous)
    || establishments.find(({ role }) => role === "manager")
    || establishments[0]
    || null;

  const select = document.querySelector("#establishment-select");
  select.replaceChildren(...establishments.map(({ id, name }) => new Option(name, id)));
  if (activeEstablishment) select.value = activeEstablishment.id;

  document.body.classList.toggle("locked", !activeEstablishment);
  document.body.classList.toggle("employee-view", activeEstablishment?.role === "employee");
  return Boolean(activeEstablishment);
}

function clearEstablishmentData() {
  employees = [];
  salesHistory = [];
  currentSchedule = null;
  calendarExceptions = [];
  assignedHours.clear();
  weekDays.forEach((day) => { day.sales = 0; });
  renderTeam();
  renderSales();
  generateSchedule();
}

async function loadEstablishment({ migrate = false } = {}) {
  clearEstablishmentData();
  if (!activeEstablishment) return;

  const status = document.querySelector("#app-status");
  status.textContent = t("A carregar o estabelecimento…");
  try {
    if (activeEstablishment.role === "employee") {
      await loadPublications();
      return;
    }
    if (migrate && !demoMode && establishments.length === 1) await migrateLocalDataToServer();
    await loadEmployees();
    await loadCalendar();
    await loadSalesHistory();
    await loadPublications();
  } finally {
    status.textContent = "";
  }
}

function readLocalJson(key, fallback) {
  try {
    const raw = readStorageValue(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function readStorageValue(key) {
  if (Object.prototype.hasOwnProperty.call(memoryStore, key)) {
    return memoryStore[key];
  }

  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage.getItem(key);
    }
  } catch {}

  return null;
}

function writeStorageValue(key, value) {
  memoryStore[key] = value;

  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(key, value);
    }
  } catch {}
}

function localId() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return `local-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function readApiError(response) {
  try {
    const body = await response.json();
    if (typeof body?.error === "string") return body.error;
    if (body?.error?.message) return body.error.message;
    return JSON.stringify(body);
  } catch {
    return response.statusText || "Erro desconhecido";
  }
}

function normalizeEmployeeRecord(emp) {
  return {
    id: emp.id,
    name: emp.name,
    role: emp.role,
    maxHours: emp.max_hours || emp.maxHours || 40,
    availability: emp.availability || {}
  };
}

// Page Navigation System
function switchPage(pageId) {
  const targetPage = pageId.replace("#", "");
  const validPages = ["escala", "equipa", "regras", "vendas", "estatisticas"];
  if (!validPages.includes(targetPage)) return;


  // Toggle page section visibility
  document.querySelectorAll(".page-section").forEach((sec) => {
    sec.classList.toggle("active", sec.id === `page-${targetPage}`);
  });

  // Update active state in navigation dock
  document.querySelectorAll(".dock-item").forEach((item) => {
    const isTarget = item.dataset.page === targetPage;
    item.classList.toggle("active", isTarget);
    if (isTarget) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  });

  // Smooth scroll to top of page section
  window.scrollTo({ top: 0, behavior: "smooth" });

  if (targetPage === "estatisticas") {
    renderStatistics();
  }

  if (window.lucide) window.lucide.createIcons();
}

async function handleLogin(event) {
  event.preventDefault();
  const email = document.querySelector("#login-email").value.trim().toLowerCase();
  const password = document.querySelector("#login-password");
  const error = document.querySelector("#login-error");
  const button = event.currentTarget.querySelector("button[type=submit]");
  button.disabled = true;
  error.textContent = "";
  try {
    const response = await apiFetch("/auth", {
      method: "POST",
      body: JSON.stringify({ email, password: password.value }),
    });
    if (response.status === 429) {
      const seconds = Number(response.headers.get("Retry-After")) || 60;
      error.textContent = `Demasiadas tentativas. Tente novamente dentro de ${Math.ceil(seconds / 60)} min.`;
      return;
    }
    if (response.status === 403) {
      error.textContent = t("A sua conta ainda não tem acesso a um estabelecimento.");
      return;
    }
    if (!response.ok) {
      error.textContent = response.status >= 500
        ? t("O serviço de autenticação está indisponível. Tente novamente mais tarde.")
        : t("Email ou palavra-passe inválidos.");
      return;
    }
    password.value = "";
    if (showSession(await response.json())) await loadEstablishment({ migrate: true });
  } catch {
    error.textContent = t("Não foi possível contactar o servidor. Verifique a ligação.");
  } finally {
    button.disabled = false;
  }
}

async function logout() {
  const error = document.querySelector("#login-error");
  try {
    const response = await apiFetch("/auth", { method: "DELETE" });
    showSession(null);
    clearEstablishmentData();
    error.textContent = response.ok ? "" : "Não foi possível confirmar o fim da sessão. Feche este separador.";
  } catch {
    document.querySelector("#app-status").textContent = "Não foi possível terminar a sessão. Tente novamente.";
  }
}

function demandLabel(value) {
  if (value >= 2100) return "Alta";
  if (value >= 1300) return "Média";
  if (value > 0) return "Baixa";
  return "Sem dados";
}

function shiftHours(shift, openTime, closeTime) {
  if (shift === "day") return `${openTime}-16:00`;
  const closeMins = normalizeEndMinutes("16:00", closeTime);
  return `${minutesToTime(closeMins - 8 * 60)}-${closeTime}`;
}

function splitRoles(role) {
  return String(role || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function roleLabel(role) {
  const roles = splitRoles(role);
  return roles.length ? roles.join(", ") : "Sem cargo";
}

function getRoleBadgeClass(role) {
  const r = (role || "").toLowerCase();
  if (r.includes("cozinha")) return "badge-cozinha";
  if (r.includes("caixa")) return "badge-caixa";
  if (r.includes("gerente")) return "badge-gerente";
  return "badge-gerente";
}

function timeToMinutes(timeStr) {
  if (!timeStr) return 0;
  const [h, m] = timeStr.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function normalizeEndMinutes(start, end) {
  const startMins = timeToMinutes(start);
  let endMins = timeToMinutes(end);
  if (endMins <= startMins) endMins += 24 * 60;
  return endMins;
}

function minutesToTime(totalMinutes) {
  const normalized = ((Math.round(totalMinutes) % (24 * 60)) + (24 * 60)) % (24 * 60);
  const hours = String(Math.floor(normalized / 60)).padStart(2, "0");
  const minutes = String(normalized % 60).padStart(2, "0");
  return `${hours}:${minutes}`;
}

function getAvailabilityIntervals(dayData) {
  if (!dayData || typeof dayData !== "object" || Array.isArray(dayData)) return [];
  const rawIntervals = Array.isArray(dayData.intervals)
    ? dayData.intervals
    : dayData.custom && dayData.start && dayData.end
      ? [{ start: dayData.start, end: dayData.end }]
      : [];

  return rawIntervals
    .filter((interval) => interval && interval.start && interval.end)
    .map((interval) => ({
      start: interval.start,
      end: interval.end,
      startMins: timeToMinutes(interval.start),
      endMins: normalizeEndMinutes(interval.start, interval.end),
    }))
    .filter((interval) => interval.endMins > interval.startMins);
}

function getShiftWindow(shift, openTime = "08:30", closeTime = "23:00") {
  const closeMins = normalizeEndMinutes("16:00", closeTime);
  const start = shift === "day" ? timeToMinutes(openTime) : closeMins - 8 * 60;
  const storeClose = shift === "day" ? timeToMinutes("16:00") : normalizeEndMinutes("16:00", closeTime);
  return { start, end: storeClose };
}

function getEmployeeShiftDetails(employee, dayKey, shift, openTime = "08:30", closeTime = "23:00") {
  const avail = employee.availability?.[dayKey];
  const defaultWindow = getShiftWindow(shift, openTime, closeTime, false);
  const shiftStartMins = defaultWindow.start;
  const shiftEndMins = defaultWindow.end;
  const defaultDuration = Math.max(0.5, (shiftEndMins - shiftStartMins) / 60);

  if (!avail) {
    return {
      duration: defaultDuration,
      display: shiftHours(shift, openTime, closeTime),
      start: minutesToTime(shiftStartMins),
      end: minutesToTime(shiftEndMins),
    };
  }

  if (Array.isArray(avail)) {
    return {
      duration: defaultDuration,
      display: shiftHours(shift, openTime, closeTime),
      start: minutesToTime(shiftStartMins),
      end: minutesToTime(shiftEndMins),
    };
  }

  const intervals = getAvailabilityIntervals(avail);
  if (intervals.length) {
    const targetWindow = getShiftWindow(shift, openTime, closeTime);
    const best = intervals
      .map((interval) => {
        const start = Math.max(interval.startMins, targetWindow.start);
        const end = Math.min(interval.endMins, targetWindow.end, start + 8 * 60);
        return { start, end, duration: Math.max(0, (end - start) / 60) };
      })
      .filter((interval) => interval.duration > 0)
      .sort((a, b) => b.duration - a.duration)[0];

    if (best) {
      return {
        duration: Math.max(0.5, best.duration),
        display: `${minutesToTime(best.start)}-${minutesToTime(best.end)}`,
        start: minutesToTime(best.start),
        end: minutesToTime(best.end),
      };
    }
  }

  return {
    duration: defaultDuration,
    display: shiftHours(shift, openTime, closeTime),
    start: minutesToTime(shiftStartMins),
    end: minutesToTime(shiftEndMins),
  };
}

function isEmployeeAvailable(employee, dayKey, shift, openTime = "08:30", closeTime = "23:00") {
  const avail = employee.availability?.[dayKey];
  if (!avail) return false;

  const intervals = getAvailabilityIntervals(avail);
  if (intervals.length) {
    const shiftWindow = getShiftWindow(shift, openTime, closeTime);
    return intervals.some((interval) => interval.startMins < shiftWindow.end && interval.endMins > shiftWindow.start);
  }

  // Se tiver shifts definidos (day/night)
  if (typeof avail === "object" && avail.shifts && avail.shifts.length > 0) {
    return avail.shifts.includes(shift);
  }

  // Se for array antigo (compatibilidade)
  if (Array.isArray(avail)) {
    return avail.includes(shift);
  }

  return false;
}

function employeeScheduleKey(employee) {
  return String(employee?.id || employee?.name || "");
}

function getWeeklyHoursTarget(employee) {
  return Math.max(0, Number(employee?.maxHours || 0));
}

function roundHours(hours) {
  return Math.round(Number(hours || 0) * 100) / 100;
}

function getAssignedHoursFor(employee, hoursMap = assignedHours) {
  return Number(hoursMap.get(employeeScheduleKey(employee)) || 0);
}

function setAssignedHoursFor(employee, hours, hoursMap = assignedHours) {
  const key = employeeScheduleKey(employee);
  if (!key) return;

  const rounded = roundHours(hours);
  if (rounded <= 0.01) {
    hoursMap.delete(key);
  } else {
    hoursMap.set(key, rounded);
  }
}

function addAssignedHoursFor(employee, delta, hoursMap = assignedHours) {
  setAssignedHoursFor(employee, getAssignedHoursFor(employee, hoursMap) + Number(delta || 0), hoursMap);
}

function getRemainingWeeklyHours(employee, hoursMap = assignedHours) {
  return Math.max(0, getWeeklyHoursTarget(employee) - getAssignedHoursFor(employee, hoursMap));
}

function formatHours(hours) {
  return `${roundHours(hours).toLocaleString(document.documentElement.lang, { maximumFractionDigits: 1 })}h`;
}

function createShiftAssignment(employee, dayKey, shift, openTime, closeTime, hoursMap = assignedHours) {
  const remainingHours = getRemainingWeeklyHours(employee, hoursMap);
  if (remainingHours < MIN_ASSIGNABLE_HOURS) return null;

  const details = getEmployeeShiftDetails(employee, dayKey, shift, openTime, closeTime);
  const duration = Math.min(details.duration, remainingHours);
  if (duration < MIN_ASSIGNABLE_HOURS) return null;

  const assignedDuration = roundHours(duration);
  const assignedStart = details.start;
  const assignedEnd = assignedDuration + 0.01 < details.duration
    ? minutesToTime(timeToMinutes(assignedStart) + assignedDuration * 60)
    : details.end;

  return {
    ...employee,
    assignedHoursText: `${assignedStart}-${assignedEnd}`,
    assignedDuration,
    assignedStart,
    assignedEnd
  };
}

function getShiftDuration(shift, openTime, closeTime) {
  const window = getShiftWindow(shift, openTime, closeTime);
  return Math.max(0, (window.end - window.start) / 60);
}

function calculateEmployeeWeeklyCapacity(employee, openTime, closeTime) {
  return weekDays.reduce((total, day) => {
    const possibleDurations = ["day", "night"]
      .filter((shift) => isEmployeeAvailable(employee, day.key, shift, openTime, closeTime))
      .map((shift) => getEmployeeShiftDetails(employee, day.key, shift, openTime, closeTime).duration);

    return total + Math.max(0, ...possibleDurations);
  }, 0);
}

function getScheduleHoursByEmployeeKey(schedule) {
  const totals = new Map();
  if (!schedule) return totals;

  weekDays.forEach((day) => {
    ["day", "night"].forEach((shift) => {
      schedule[day.key]?.[shift]?.forEach((person) => {
        const key = employeeScheduleKey(person);
        totals.set(key, (totals.get(key) || 0) + (person.assignedDuration || 0));
      });
    });
  });

  return totals;
}

function getWeeklyLoadGaps(schedule, employeeList = employees) {
  const totals = getScheduleHoursByEmployeeKey(schedule);

  return employeeList
    .map((employee) => {
      const target = getWeeklyHoursTarget(employee);
      const assigned = totals.get(employeeScheduleKey(employee)) || 0;
      return {
        employee,
        target,
        assigned,
        missing: Math.max(0, target - assigned)
      };
    })
    .filter((item) => item.target > 0 && item.missing > 0.1);
}

function getScheduleCapacityWarnings(employeeList, baseDayRequired, baseNightRequired, openTime, closeTime) {
  const warnings = [];
  const totalTargetHours = employeeList.reduce((sum, employee) => sum + getWeeklyHoursTarget(employee), 0);
  const totalRequiredSlots = (baseDayRequired + baseNightRequired) * weekDays.length;
  const totalRequiredHours = weekDays.length * (
    baseDayRequired * getShiftDuration("day", openTime, closeTime) +
    baseNightRequired * getShiftDuration("night", openTime, closeTime)
  );
  const employeesWithHours = employeeList.filter((employee) => getWeeklyHoursTarget(employee) >= MIN_ASSIGNABLE_HOURS);

  if (totalTargetHours > totalRequiredHours + 0.1) {
    warnings.push(`Carga semanal total (${formatHours(totalTargetHours)}) acima das horas base dos turnos (${formatHours(totalRequiredHours)}); a escala pode precisar de sobrecobertura.`);
  }

  if (employeesWithHours.length > totalRequiredSlots) {
    warnings.push(`${employeesWithHours.length} colaboradores com carga semanal para ${totalRequiredSlots} vagas base; a escala pode precisar de sobrecobertura.`);
  }

  const unavailableEnough = employeeList
    .map((employee) => ({
      employee,
      capacity: calculateEmployeeWeeklyCapacity(employee, openTime, closeTime),
      target: getWeeklyHoursTarget(employee)
    }))
    .filter((item) => item.target > item.capacity + 0.1);

  if (unavailableEnough.length) {
    const sample = unavailableEnough
      .slice(0, 3)
      .map((item) => `${item.employee.name}: ${formatHours(item.capacity)}/${formatHours(item.target)}`)
      .join(", ");
    const suffix = unavailableEnough.length > 3 ? ` +${unavailableEnough.length - 3}` : "";
    warnings.push(`Disponibilidade insuficiente para ${sample}${suffix}.`);
  }

  return warnings;
}

function updateScheduleAlert(schedule, weeklyGaps, capacityWarnings) {
  const alertEl = document.querySelector("#schedule-alert");
  if (!alertEl) return;

  const messages = [];
  if (weeklyGaps.length) {
    const gapsText = weeklyGaps
      .slice(0, 5)
      .map((item) => `${item.employee.name}: faltam ${formatHours(item.missing)}`)
      .join(", ");
    const suffix = weeklyGaps.length > 5 ? ` +${weeklyGaps.length - 5}` : "";
    messages.push(`Por cumprir: ${gapsText}${suffix}.`);
  }

  messages.push(...capacityWarnings);

  if (!schedule || messages.length === 0) {
    alertEl.hidden = true;
    alertEl.innerHTML = "";
    return;
  }

  const title = weeklyGaps.length ? "Horas semanais por cumprir" : "Atenção à capacidade";
  alertEl.hidden = false;
  alertEl.innerHTML = `
    <strong>${escapeHtml(title)}</strong>
    ${messages.map((message) => `<span>${escapeHtml(message)}</span>`).join("<br>")}
  `;
}

async function loadSalesHistory() {
  try {
    const response = await apiFetch("/sales");
    if (!response.ok) throw new Error(await readApiError(response));

    salesHistory = await response.json();
    if (salesHistory.length > 0 && weekDays.every((d) => d.sales === 0)) {
      const latestWeek = salesHistory[0];
      if (latestWeek && latestWeek.sales) {
        weekDays.forEach((day) => {
          if (latestWeek.sales[day.key] !== undefined) {
            day.sales = Number(latestWeek.sales[day.key]);
          }
        });
      }
    }
    renderSales();
    renderMobileDaySelector();
    generateSchedule();
    renderStatistics();
  } catch (err) {
    console.error("Erro ao carregar histórico de vendas:", err);
    salesHistory = [];
    renderSales();
    renderMobileDaySelector();
    generateSchedule();
    renderStatistics();
  }
}

async function saveSalesHistory() {
  const entry = {
    id: localId(),
    recorded_at: new Date().toISOString(),
    sales: Object.fromEntries(weekDays.map((day) => [day.key, Number(day.sales || 0)])),
    created_at: new Date().toISOString(),
  };

  const response = await apiFetch("/sales", {
    method: "POST",
    body: JSON.stringify({
      sales: entry.sales
    }),
  });
  if (!response.ok) throw new Error(await readApiError(response));
  await loadSalesHistory();
}

async function migrateLocalDataToServer() {
  if (readStorageValue(LOCAL_MIGRATION_KEY) === "true") return;

  const localEmployees = readLocalJson(LOCAL_EMPLOYEES_KEY, []).map(normalizeEmployeeRecord);
  const localSalesHistory = readLocalJson(LOCAL_SALES_KEY, []);
  if (!localEmployees.length && !localSalesHistory.length) {
    writeStorageValue(LOCAL_MIGRATION_KEY, "true");
    return;
  }

  try {
    const currentResponse = await apiFetch("/employees");
    if (!currentResponse.ok) throw new Error(await readApiError(currentResponse));

    const currentEmployees = (await currentResponse.json()).map(normalizeEmployeeRecord);
    const existing = new Set(
      currentEmployees.map((employee) => `${employee.name}|${employee.role}`.toLowerCase()),
    );

    for (const employee of localEmployees) {
      const signature = `${employee.name}|${employee.role}`.toLowerCase();
      if (existing.has(signature)) continue;

      const response = await apiFetch("/employees", {
        method: "POST",
        body: JSON.stringify({
          name: employee.name,
          role: employee.role,
          maxHours: employee.maxHours,
          availability: employee.availability,
        }),
      });
      if (!response.ok) throw new Error(await readApiError(response));
      existing.add(signature);
    }

    for (const week of localSalesHistory) {
      if (!week || !week.sales) continue;
      const response = await apiFetch("/sales", {
        method: "POST",
        body: JSON.stringify({ sales: week.sales }),
      });
      if (!response.ok) throw new Error(await readApiError(response));
    }

    writeStorageValue(LOCAL_MIGRATION_KEY, "true");
  } catch (err) {
    console.error("Erro ao migrar dados locais para Supabase:", err);
  }
}

function salesSuggestions() {
  if (salesHistory.length < 1) return null;

  return Object.fromEntries(
    weekDays.map((day) => {
      const values = salesHistory
        .map((week) => Number(week.sales?.[day.key] || 0))
        .filter((value) => value > 0);
      const average =
        values.length > 0
          ? Math.round(values.reduce((total, value) => total + value, 0) / values.length)
          : day.sales;
      return [day.key, average];
    }),
  );
}

function updateSalesHistoryStatus() {
  const status = document.querySelector("#sales-history-status");
  const applyButton = document.querySelector("#apply-sales-suggestion");
  const weekCount = salesHistory.length;

  if (status) {
    status.textContent =
      weekCount === 0
        ? "Sem histórico"
        : `${weekCount} semana${weekCount > 1 ? "s" : ""} no histórico`;
  }
  if (applyButton) {
    applyButton.disabled = weekCount < 1;
  }
}

function renderSales() {
  const list = document.querySelector("#sales-list");
  if (!list) return;
  const suggestions = salesSuggestions();
  list.innerHTML = "";

  weekDays.forEach((day) => {
    const row = document.createElement("label");
    row.className = "sale-row";
    row.innerHTML = `
      <span>${day.label.slice(0, 3)}</span>
      <input type="number" min="0" step="50" value="${day.sales}" data-sales="${day.key}" />
      <strong class="demand">${demandLabel(day.sales)}</strong>
      <small class="sale-hint">${
        suggestions
          ? `Sugestão pelo histórico: ${suggestions[day.key].toLocaleString(document.documentElement.lang)}€`
          : "Registe uma semana completa para ativar sugestão"
      }</small>
    `;
    list.append(row);
  });

  updateSalesHistoryStatus();

  list.oninput = (event) => {
    const input = event.target.closest("[data-sales]");
    if (!input) return;
    const day = weekDays.find((item) => item.key === input.dataset.sales);
    day.sales = Number(input.value || 0);
    const demandEl = input.nextElementSibling;
    if (demandEl) demandEl.textContent = demandLabel(day.sales);
    renderMobileDaySelector();
    generateSchedule();
    renderStatistics();
  };
}

async function registerSalesWeek() {
  try {
    await saveSalesHistory();
    renderSales();
    generateSchedule();
    renderStatistics();
  } catch (err) {
    console.error("Erro ao guardar histórico de vendas:", err);
    alert(`Erro ao guardar vendas: ${err.message}`);
  }
}

function applySalesSuggestion() {
  const suggestions = salesSuggestions();
  if (!suggestions) return;

  weekDays.forEach((day) => {
    day.sales = suggestions[day.key];
  });
  renderSales();
  renderMobileDaySelector();
  generateSchedule();
  renderStatistics();
}

async function loadEmployees() {
  try {
    const response = await apiFetch("/employees");
    if (!response.ok) throw new Error(await readApiError(response));

    const data = await response.json();
    employees = data.map(normalizeEmployeeRecord);
    renderTeam();
    generateSchedule();
    renderStatistics();
  } catch (err) {
    console.error("Erro ao carregar colaboradores:", err);
    employees = [];
    renderTeam();
    generateSchedule();
    renderStatistics();
  }
}

function renderMatrixGrid(currentAvailability = {}) {
  const container = document.querySelector("#availability-matrix-grid");
  if (!container) return;
  const openTime = document.querySelector("#open-time")?.value || "08:30";
  const closeTime = document.querySelector("#close-time")?.value || "23:00";
  container.innerHTML = "";

  weekDays.forEach((day) => {
    const dayData = currentAvailability[day.key];
    let hasDay = false;
    let hasNight = false;
    let intervals = [];

    if (Array.isArray(dayData)) {
      hasDay = dayData.includes("day");
      hasNight = dayData.includes("night");
    } else if (typeof dayData === "object" && dayData !== null) {
      hasDay = (dayData.shifts || []).includes("day");
      hasNight = (dayData.shifts || []).includes("night");
      intervals = getAvailabilityIntervals(dayData).map((interval) => ({
        start: interval.start,
        end: interval.end,
      }));
    }

    if (!intervals.length) intervals = [{ start: "09:00", end: "17:00" }];
    const hasSpecificHours = getAvailabilityIntervals(dayData).length > 0;

    const row = document.createElement("div");
    row.className = "matrix-row";
    row.innerHTML = `
      <span class="matrix-day-name">${day.label}</span>
      <div class="matrix-options">
        <label class="matrix-check">
          <input type="checkbox" name="avail-shift-${day.key}" value="day" ${hasDay ? "checked" : ""}>
          <span>Dia (${escapeHtml(shiftHours("day", openTime, closeTime))})</span>
        </label>
        <label class="matrix-check">
          <input type="checkbox" name="avail-shift-${day.key}" value="night" ${hasNight ? "checked" : ""}>
          <span>Noite (${escapeHtml(shiftHours("night", openTime, closeTime))})</span>
        </label>
        <div class="custom-hours-box">
          <label class="matrix-check custom-toggle">
            <input type="checkbox" name="avail-custom-toggle-${day.key}" value="1" ${hasSpecificHours ? "checked" : ""} data-day-toggle="${day.key}">
            <span>Horários Específicos</span>
          </label>
          <div class="custom-time-inputs ${hasSpecificHours ? '' : 'hidden'}" id="custom-inputs-${day.key}" data-interval-list="${day.key}">
            ${intervals.map((interval, index) => `
              <div class="availability-interval-row">
                <input type="time" name="avail-start-${day.key}" value="${escapeHtml(interval.start)}">
                <span>${t("até")}</span>
                <input type="time" name="avail-end-${day.key}" value="${escapeHtml(interval.end)}">
                <button class="icon-btn remove-interval" type="button" data-remove-interval="${day.key}" aria-label="Remover horário" ${index === 0 ? "disabled" : ""}>
                  <i data-lucide="trash-2"></i>
                </button>
              </div>
            `).join("")}
            <button class="secondary-action compact-action add-interval" type="button" data-add-interval="${day.key}">
              <i data-lucide="user-plus"></i>
              Adicionar horário
            </button>
          </div>
        </div>
      </div>
    `;
    container.appendChild(row);
  });

  container.querySelectorAll("[data-day-toggle]").forEach((checkbox) => {
    checkbox.addEventListener("change", (e) => {
      const dayKey = e.target.dataset.dayToggle;
      const inputsBox = container.querySelector(`#custom-inputs-${dayKey}`);
      if (inputsBox) {
        inputsBox.classList.toggle("hidden", !e.target.checked);
      }
    });
  });

  container.querySelectorAll("[data-add-interval]").forEach((button) => {
    button.addEventListener("click", () => {
      const dayKey = button.dataset.addInterval;
      const list = container.querySelector(`[data-interval-list="${dayKey}"]`);
      if (!list) return;
      const [nightStart, nightEnd] = shiftHours("night", openTime, closeTime).split("-");
      const row = document.createElement("div");
      row.className = "availability-interval-row";
      row.innerHTML = `
        <input type="time" name="avail-start-${dayKey}" value="${escapeHtml(nightStart)}">
        <span>${t("até")}</span>
        <input type="time" name="avail-end-${dayKey}" value="${escapeHtml(nightEnd)}">
        <button class="icon-btn remove-interval" type="button" data-remove-interval="${dayKey}" aria-label="Remover horário">
          <i data-lucide="trash-2"></i>
        </button>
      `;
      list.insertBefore(row, button);
      if (window.lucide) window.lucide.createIcons();
    });
  });

  container.onclick = (event) => {
    const removeButton = event.target.closest("[data-remove-interval]");
    if (!removeButton || removeButton.disabled) return;
    removeButton.closest(".availability-interval-row")?.remove();
  };

  if (window.lucide) window.lucide.createIcons();
}

function openEmployeeModal(employeeToEdit = null) {
  const modal = document.querySelector("#employee-modal");
  const title = document.querySelector("#modal-title");
  const empIdInput = document.querySelector("#emp-id");
  const nameInput = document.querySelector("#emp-name");
  const roleInput = document.querySelector("#emp-role");
  const hoursInput = document.querySelector("#emp-max-hours");

  if (employeeToEdit) {
    title.textContent = "Editar Colaborador";
    empIdInput.value = employeeToEdit.id;
    nameInput.value = employeeToEdit.name;
    roleInput.value = employeeToEdit.role;
    hoursInput.value = employeeToEdit.maxHours;
    renderMatrixGrid(employeeToEdit.availability);
  } else {
    title.textContent = "Adicionar Colaborador";
    empIdInput.value = "";
    nameInput.value = "";
    roleInput.value = "";
    hoursInput.value = 40;
    renderMatrixGrid({
      seg: { shifts: ["day", "night"], custom: false },
      ter: { shifts: ["day", "night"], custom: false },
      qua: { shifts: ["day", "night"], custom: false },
      qui: { shifts: ["day", "night"], custom: false },
      sex: { shifts: ["day", "night"], custom: false },
      sab: { shifts: ["day", "night"], custom: false },
      dom: { shifts: ["day", "night"], custom: false }
    });
  }

  modal.setAttribute("aria-hidden", "false");
  modal.classList.add("open");
  if (window.lucide) window.lucide.createIcons();
}

function closeEmployeeModal() {
  const modal = document.querySelector("#employee-modal");
  if (!modal) return;
  modal.setAttribute("aria-hidden", "true");
  modal.classList.remove("open");
}

async function handleEmployeeFormSubmit(event) {
  event.preventDefault();
  const id = document.querySelector("#emp-id").value;
  const name = document.querySelector("#emp-name").value.trim();
  const role = document.querySelector("#emp-role").value;
  const maxHours = Number(document.querySelector("#emp-max-hours").value || 40);

  const availability = {};
  weekDays.forEach((day) => {
    const shiftsChecked = Array.from(
      document.querySelectorAll(`input[name="avail-shift-${day.key}"]:checked`)
    ).map((cb) => cb.value);

    const isCustom = document.querySelector(`input[name="avail-custom-toggle-${day.key}"]`)?.checked || false;
    const startInputs = Array.from(document.querySelectorAll(`input[name="avail-start-${day.key}"]`));
    const endInputs = Array.from(document.querySelectorAll(`input[name="avail-end-${day.key}"]`));
    const intervals = startInputs
      .map((input, index) => ({
        start: input.value || "09:00",
        end: endInputs[index]?.value || "17:00",
      }))
      .filter((interval) => interval.start && interval.end);

    availability[day.key] = {
      shifts: shiftsChecked,
      custom: isCustom,
      start: intervals[0]?.start || "09:00",
      end: intervals[0]?.end || "17:00",
      intervals: isCustom ? intervals : []
    };
  });

  const payload = { name, role, maxHours, availability };
  const saveButton = document.querySelector("#modal-save");
  if (saveButton) saveButton.disabled = true;
  try {
    const response = await apiFetch("/employees", {
      method: id ? "PUT" : "POST",
      body: JSON.stringify(id ? { ...payload, id } : payload)
    });

    if (!response.ok) throw new Error(await readApiError(response));

    const saved = normalizeEmployeeRecord(await response.json());
    if (id) {
      employees = employees.map((employee) => String(employee.id) === String(id) ? saved : employee);
    } else {
      employees = [...employees, saved];
    }
    closeEmployeeModal();
    renderTeam();
    generateSchedule();
    renderStatistics();
  } catch (err) {
    console.error("Erro ao guardar colaborador:", err);
    alert(`Erro ao guardar colaborador: ${err.message}`);
  } finally {
    if (saveButton) saveButton.disabled = false;
  }
}

function formatAvailabilityTag(dayData) {
  if (Array.isArray(dayData)) {
    return dayData.map(s => s === "day" ? "Dia" : "Noite").join("/");
  }
  if (typeof dayData === "object" && dayData !== null) {
    const intervals = getAvailabilityIntervals(dayData);
    if (intervals.length) {
      return intervals.map((interval) => `${escapeHtml(interval.start)}-${escapeHtml(interval.end)}`).join(", ");
    }
    if (dayData.shifts && dayData.shifts.length) {
      return dayData.shifts.map(s => s === "day" ? "Dia" : "Noite").join("/");
    }
  }
  return "";
}

function renderTeam() {
  const grid = document.querySelector("#team-grid");
  if (!grid) return;
  grid.innerHTML = "";

  if (employees.length === 0) {
    grid.innerHTML = `
      <div class="empty-state">
        <i data-lucide="users"></i>
        <p>Nenhum colaborador registado.</p>
        <button class="secondary-action compact-action" id="empty-add-emp" type="button">
          <i data-lucide="user-plus"></i> Adicionar Colaborador
        </button>
      </div>
    `;
    const emptyBtn = document.querySelector("#empty-add-emp");
    if (emptyBtn) emptyBtn.onclick = () => openEmployeeModal();
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  employees.forEach((employee) => {
    const card = document.createElement("article");
    card.className = "member-card";
    const availableDays = weekDays
      .map((day) => {
        const tagText = formatAvailabilityTag(employee.availability?.[day.key]);
        if (!tagText) return "";
        return `<span>${escapeHtml(t(day.label).slice(0, 3))}: ${tagText}</span>`;
      })
      .filter(Boolean)
      .join("");

    const roleBadges = splitRoles(employee.role)
      .map((role) => `<span class="role-badge ${escapeHtml(getRoleBadgeClass(role))}">${escapeHtml(role)}</span>`)
      .join("");

    card.innerHTML = `
      <div class="member-top">
        <div class="member-info">
          <div class="avatar">${escapeHtml(employee.name.slice(0, 1).toUpperCase())}</div>
          <div>
            <strong>${escapeHtml(employee.name)}</strong>
            <div class="role-group">
              ${roleBadges || `<span class="role-badge ${escapeHtml(getRoleBadgeClass(employee.role))}">${escapeHtml(roleLabel(employee.role))}</span>`}
              <small>${escapeHtml(employee.maxHours)}h/sem</small>
            </div>
          </div>
        </div>
        <div class="member-actions">
          <button class="icon-btn edit-member" type="button" data-edit-employee="${escapeHtml(employee.id)}" aria-label="Editar ${escapeHtml(employee.name)}">
            <i data-lucide="pencil"></i>
          </button>
          <button class="icon-btn remove-member" type="button" data-remove-employee="${escapeHtml(employee.id)}" aria-label="Remover ${escapeHtml(employee.name)}">
            <i data-lucide="trash-2"></i>
          </button>
        </div>
      </div>
      <div class="availability-tags">${availableDays || '<span>Sem disponibilidade configurada</span>'}</div>
    `;
    grid.append(card);
  });

  if (window.lucide) {
    window.lucide.createIcons();
  }
}

function pickEmployees(dayKey, shift, required, openTime, closeTime) {
  const available = employees
    .filter((employee) => isEmployeeAvailable(employee, dayKey, shift, openTime, closeTime))
    .sort((a, b) => {
      // Priorizar colaboradores com menos horas atribuídas
      const hoursA = getAssignedHoursFor(a);
      const hoursB = getAssignedHoursFor(b);

      // Se um está mais perto de cumprir a carga, dar prioridade ao outro
      const remainingA = getWeeklyHoursTarget(a) - hoursA;
      const remainingB = getWeeklyHoursTarget(b) - hoursB;

      // Primeiro, ordenar por quem tem mais horas disponíveis
      if (remainingA !== remainingB) {
        return remainingB - remainingA;
      }

      // Depois, por quem tem menos horas atribuídas
      return hoursA - hoursB;
    });

  const selected = [];

  for (const employee of available) {
    const assignment = createShiftAssignment(employee, dayKey, shift, openTime, closeTime);

    if (assignment) {
      selected.push(assignment);
      addAssignedHoursFor(employee, assignment.assignedDuration);
    }
  }

  return selected;
}

function renderMobileDaySelector() {
  const bar = document.querySelector("#mobile-day-selector");
  if (!bar) return;

  bar.innerHTML = "";
  weekDays.forEach((day) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `day-tab ${day.key === selectedDayKey ? "active" : ""}`;
    btn.dataset.day = day.key;
    btn.innerHTML = `
      <span class="day-tab-name">${day.label.slice(0, 3)}</span>
      <span class="day-tab-val">${day.sales ? `${day.sales}€` : "-"}</span>
    `;
    btn.onclick = () => {
      selectedDayKey = day.key;
      renderMobileDaySelector();
      if (currentSchedule) {
        renderCurrentSchedule();
      } else {
        generateSchedule();
      }
    };
    bar.appendChild(btn);
  });
}

function clearSchedule() {
  const grid = document.querySelector("#schedule-grid");
  if (!grid) return;
  grid.innerHTML = "";
  currentSchedule = null;

  const coverageStatusEl = document.querySelector("#coverage-status");
  if (coverageStatusEl) {
    coverageStatusEl.textContent = t("Escala limpa");
    coverageStatusEl.className = "status-badge";
  }

  updateScheduleAlert(null, [], []);
  assignedHours.clear();
}

function durationBetweenTimes(start, end) {
  return Math.max(0.5, (normalizeEndMinutes(start, end) - timeToMinutes(start)) / 60);
}

function recalculateAssignedHoursFromSchedule(schedule) {
  assignedHours.clear();
  if (!schedule) return;

  weekDays.forEach((day) => {
    ["day", "night"].forEach((shift) => {
      schedule[day.key][shift].forEach((person) => {
        addAssignedHoursFor(person, person.assignedDuration || 0);
      });
    });
  });
}

// ============================================
// FUNÇÃO PRINCIPAL DE GERAÇÃO DE ESCALA (REFATORADA)
// ============================================
function schedulingRules() {
  const required = getScheduleRequirements();
  const week = document.querySelector("#schedule-week").value || initialWeek();
  return {
    openTime: document.querySelector("#open-time").value || "08:30",
    closeTime: document.querySelector("#close-time").value || "23:00",
    minRestHours: Number(document.querySelector("#min-rest").value || 11),
    maxWeeklyHours: Number(document.querySelector("#max-weekly").value || 48),
    maxShiftHours: Number(document.querySelector("#max-shift").value || 8),
    required,
    ...calendarBlocks(week, calendarExceptions),
  };
}

function initialWeek() {
  const today = new Date();
  const iso = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, "0"), String(today.getDate()).padStart(2, "0")].join("-");
  return weekMonday(iso);
}

async function loadPublications(version) {
  if (!activeEstablishment) return;
  const { id, role } = activeEstablishment;
  const week = document.querySelector(role === "manager" ? "#schedule-week" : "#employee-week").value;
  const root = document.querySelector(role === "manager" ? "#schedule-history" : "#employee-schedule-status");
  const parameters = new URLSearchParams({ week });
  if (version) parameters.set("id", version);
  try {
    const response = await apiFetch("/schedules?" + parameters);
    if (!response.ok) throw new Error(await readApiError(response));
    const publication = await response.json();
    if (activeEstablishment?.id !== id) return;
    showPublishedSchedules(publication, root, week, role, {
      showVersion: loadPublications,
      acknowledge: async (publicationId) => {
        try {
          const receipt = await apiFetch("/schedules", { method: "PUT", body: JSON.stringify({ publicationId }) });
          if (!receipt.ok) throw new Error(await readApiError(receipt));
          await loadPublications();
        } catch {
          document.querySelector("#app-status").textContent = t("Não foi possível marcar a escala como lida.");
        }
      },
    });
  } catch {
    if (activeEstablishment?.id === id) root.textContent = t("Não foi possível carregar as escalas publicadas.");
  }
}

function printSchedule() {
  if (!currentSchedule) return;
  const week = document.querySelector("#schedule-week").value;
  const names = new Map(employees.map(({ id, name }) => [id, name]));
  const shifts = scheduleRows().map((row) => ({
    employee_name: names.get(row.employeeId) || "",
    day_index: row.day, slot: row.shift, starts_at: row.start, ends_at: row.end,
  }));
  const title = document.createElement("h1");
  title.textContent = `${activeEstablishment.name} · ${week}`;
  document.querySelector("#schedule-print").replaceChildren(title, shiftTable(shifts, week, true));
  window.print();
}

async function exportSchedule(event) {
  if (!currentSchedule) return;
  const button = event.currentTarget;
  const weekStart = document.querySelector("#schedule-week").value;
  const status = document.querySelector("#schedule-feedback");
  button.disabled = true;
  try {
    const response = await apiFetch("/export", {
      method: "POST",
      body: JSON.stringify({ weekStart, shifts: scheduleRows(), rules: schedulingRules(),
        language: document.documentElement.lang === "en" ? "en" : "pt" }),
    });
    if (!response.ok) throw new Error(await readApiError(response));
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = `schedule-${weekStart}.xlsx`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    status.textContent = t("Não foi possível exportar a escala.");
  } finally {
    button.disabled = false;
  }
}

async function publishSchedule(event) {
  const status = document.querySelector("#schedule-feedback");
  const button = event.currentTarget;
  const weekStart = document.querySelector("#schedule-week").value;
  if (!currentSchedule) {
    status.textContent = "Gere uma escala antes de publicar.";
    return;
  }
  const shifts = scheduleRows();
  const rules = schedulingRules();
  if (scheduleConflicts(shifts, employees, rules).length) {
    status.textContent = "Resolva os conflitos de disponibilidade, descanso ou horas antes de publicar.";
    return;
  }
  button.disabled = true;
  status.textContent = t("A publicar a escala…");
  try {
    const response = await apiFetch("/schedules", { method: "POST", body: JSON.stringify({ weekStart, shifts, rules }) });
    if (!response.ok) {
      status.textContent = response.status === 422
        ? "A escala tem conflitos. Atualize os dados e reveja os turnos."
        : t("Não foi possível publicar esta escala.");
      return;
    }
    status.textContent = t("Escala publicada. Os colaboradores podem consultá-la na área individual.");
    await loadPublications();
  } catch {
    status.textContent = t("Não foi possível contactar o servidor.");
  } finally {
    button.disabled = false;
  }
}

async function loadCalendar() {
  const status = document.querySelector("#calendar-feedback");
  const root = document.querySelector("#calendar-exceptions");
  const select = document.querySelector("#exception-employee");
  const id = activeEstablishment?.id;
  select.replaceChildren(...employees.map(({ id, name }) => new Option(name, id)));
  try {
    const response = await apiFetch("/calendar");
    if (!response.ok) throw new Error(await readApiError(response));
    const exceptions = await response.json();
    if (activeEstablishment?.id !== id) return;
    calendarExceptions = exceptions;
    renderCalendar(exceptions, employees, root, async (id, label) => {
      if (!confirm(`Remover «${label}» do calendário?`)) return;
      try {
        const removal = await apiFetch("/calendar?id=" + encodeURIComponent(id), { method: "DELETE" });
        if (!removal.ok) throw new Error(await readApiError(removal));
        await loadCalendar();
        refreshScheduleConflicts();
      } catch {
        status.textContent = "Não foi possível remover este registo.";
      }
    });
  } catch {
    status.textContent = t("Não foi possível carregar o calendário.");
  }
}

async function saveCalendarException(event) {
  event.preventDefault();
  const button = event.currentTarget.querySelector("button");
  const status = document.querySelector("#calendar-feedback");
  const body = {
    employeeId: document.querySelector("#exception-employee").value,
    kind: document.querySelector("#exception-kind").value,
    startsOn: document.querySelector("#exception-start").value,
    endsOn: document.querySelector("#exception-end").value,
    label: document.querySelector("#exception-label").value,
  };
  button.disabled = true;
  try {
    const response = await apiFetch("/calendar", { method: "POST", body: JSON.stringify(body) });
    if (!response.ok) throw new Error(await readApiError(response));
    await loadCalendar();
    refreshScheduleConflicts();
    status.textContent = t("Registo guardado.");
  } catch {
    status.textContent = t("Não foi possível guardar. Confirme o colaborador e as datas.");
  } finally {
    button.disabled = false;
  }
}

function refreshScheduleConflicts() {
  const feedback = document.querySelector("#schedule-feedback");
  const conflicts = currentSchedule ? scheduleConflicts(scheduleRows(), employees, schedulingRules()) : [];
  const labels = {
    availability: "fora da disponibilidade",
    duration: "duração inválida",
    rest: "descanso insuficiente",
    weekly: "limite semanal excedido",
    employee: "colaborador indisponível",
  };
  feedback.textContent = conflicts.slice(0, 4).map(({ row, code }) => {
    const name = employees.find(({ id }) => id === row.employeeId)?.name || "Colaborador";
    return `${name} · ${weekDays[row.day].label}: ${labels[code]}.`;
  }).join(" ");
}

function scheduleRows(schedule = currentSchedule) {
  if (!schedule) return [];
  return weekDays.flatMap(({ key }, day) => ["day", "night"].flatMap((shift) =>
    schedule[key][shift].map((person) => ({
      employeeId: String(person.id), day, shift, start: person.assignedStart, end: person.assignedEnd,
    })),
  ));
}

function generateSchedule() {
  if (!employees.length) {
    clearSchedule();
    return;
  }
  currentSchedule = generateWeeklySchedule(employees, schedulingRules());
  recalculateAssignedHoursFromSchedule(currentSchedule);
  renderCurrentSchedule();
  renderStatistics();
}

function getInitials(name) {
  if (!name) return "";
  const parts = name.trim().split(" ");
  if (parts.length === 1) {
    return parts[0].slice(0, 3).toUpperCase();
  }
  return parts.map(part => part.slice(0, 1).toUpperCase()).join("");
}

function getScheduleRequirements() {
  return {
    day: Number(document.querySelector("#day-required")?.value || 3),
    night: Number(document.querySelector("#night-required")?.value || 3),
  };
}

function updateScheduleCoverageStatus(schedule = currentSchedule) {
  const coverageStatusEl = document.querySelector("#coverage-status");
  if (!coverageStatusEl || !schedule) return;

  const required = getScheduleRequirements();
  const openTime = document.querySelector("#open-time")?.value || "08:30";
  const closeTime = document.querySelector("#close-time")?.value || "23:00";
  const emptyShifts = [];
  let conflicts = 0;

  weekDays.forEach((day) => {
    const dayCount = schedule[day.key]?.day?.length || 0;
    const nightCount = schedule[day.key]?.night?.length || 0;

    conflicts += Math.max(0, required.day - dayCount);
    conflicts += Math.max(0, required.night - nightCount);

    if (dayCount === 0) emptyShifts.push(`${day.label} (manhã)`);
    if (nightCount === 0) emptyShifts.push(`${day.label} (noite)`);
  });

  const weeklyGaps = getWeeklyLoadGaps(schedule);
  const capacityWarnings = getScheduleCapacityWarnings(employees, required.day, required.night, openTime, closeTime);
  updateScheduleAlert(schedule, weeklyGaps, capacityWarnings);

  if (emptyShifts.length === 0 && conflicts === 0 && weeklyGaps.length === 0) {
    coverageStatusEl.textContent = "Cobertura e horas completas";
    coverageStatusEl.className = "status-badge success";
  } else if (emptyShifts.length > 0) {
    coverageStatusEl.textContent = `Sem cobertura em: ${emptyShifts.join(", ")}`;
    coverageStatusEl.className = "status-badge error";
  } else if (weeklyGaps.length > 0) {
    coverageStatusEl.textContent = `Horas em falta: ${weeklyGaps.length} colaborador${weeklyGaps.length > 1 ? "es" : ""}`;
    coverageStatusEl.className = "status-badge warning";
  } else {
    coverageStatusEl.textContent = `Faltam ${conflicts} vaga${conflicts > 1 ? "s" : ""} - escala ajustável`;
    coverageStatusEl.className = "status-badge warning";
  }
}

function assignedEmployeeIdsForDay(dayKey) {
  const daySchedule = currentSchedule?.[dayKey];
  if (!daySchedule) return new Set();
  return new Set(
    [...daySchedule.day, ...daySchedule.night].map((person) => employeeScheduleKey(person)),
  );
}

function scheduleHoursByEmployeeId(schedule = currentSchedule) {
  const totals = new Map();
  if (!schedule) return totals;

  weekDays.forEach((day) => {
    ["day", "night"].forEach((shift) => {
      schedule[day.key]?.[shift]?.forEach((person) => {
        const key = employeeScheduleKey(person);
        totals.set(key, (totals.get(key) || 0) + (person.assignedDuration || 0));
      });
    });
  });

  return totals;
}

function scheduleAddOptions(dayKey, shiftKey) {
  const openTime = document.querySelector("#open-time")?.value || "08:30";
  const closeTime = document.querySelector("#close-time")?.value || "23:00";
  const assignedToday = assignedEmployeeIdsForDay(dayKey);
  const totals = scheduleHoursByEmployeeId();

  return employees
    .filter((employee) => !assignedToday.has(employeeScheduleKey(employee)))
    .map((employee) => {
      const details = getEmployeeShiftDetails(employee, dayKey, shiftKey, openTime, closeTime);
      const isAvailable = isEmployeeAvailable(employee, dayKey, shiftKey, openTime, closeTime);
      const currentTotal = totals.get(employeeScheduleKey(employee)) || 0;
      const remainingHours = getWeeklyHoursTarget(employee) - currentTotal;
      const totalAfter = currentTotal + details.duration;
      const warnings = [];
      if (!isAvailable) warnings.push("fora da disponibilidade");
      if (remainingHours < MIN_ASSIGNABLE_HOURS) warnings.push("sem horas restantes");
      else if (totalAfter > getWeeklyHoursTarget(employee)) warnings.push(`ajusta para ${formatHours(remainingHours)}`);
      const suffix = warnings.length ? ` (${warnings.join(", ")})` : "";
      return {
        id: employeeScheduleKey(employee),
        label: `${employee.name} · ${roleLabel(employee.role)}${suffix}`,
      };
    });
}

function addEmployeeToSchedule(dayKey, shiftKey, employeeId) {
  if (!currentSchedule) return;

  if (!employeeId) {
    alert("Escolha uma pessoa para adicionar ao turno.");
    return;
  }

  const employee = employees.find((item) => employeeScheduleKey(item) === String(employeeId));
  if (!employee) return;

  if (assignedEmployeeIdsForDay(dayKey).has(employeeScheduleKey(employee))) {
    alert("Esta pessoa já está atribuída neste dia.");
    return;
  }

  const openTime = document.querySelector("#open-time")?.value || "08:30";
  const closeTime = document.querySelector("#close-time")?.value || "23:00";
  const scheduleTotals = getScheduleHoursByEmployeeKey(currentSchedule);
  const assignment = createShiftAssignment(employee, dayKey, shiftKey, openTime, closeTime, scheduleTotals);

  if (!assignment) {
    alert("Esta pessoa já cumpriu a carga semanal ou não tem horas suficientes para este turno.");
    return;
  }

  currentSchedule[dayKey][shiftKey].push(assignment);

  recalculateAssignedHoursFromSchedule(currentSchedule);
  renderCurrentSchedule();
  renderStatistics();
}

function removeEmployeeFromSchedule(dayKey, shiftKey, employeeId) {
  if (!currentSchedule) return;

  const shiftPeople = currentSchedule[dayKey]?.[shiftKey];
  if (!shiftPeople) return;

  currentSchedule[dayKey][shiftKey] = shiftPeople.filter(
    (person) => employeeScheduleKey(person) !== String(employeeId),
  );

  recalculateAssignedHoursFromSchedule(currentSchedule);
  renderCurrentSchedule();
  renderStatistics();
}

function renderCurrentSchedule() {
  const grid = document.querySelector("#schedule-grid");
  if (!grid || !currentSchedule) return;

  const openTime = document.querySelector("#open-time")?.value || "08:30";
  const closeTime = document.querySelector("#close-time")?.value || "23:00";
  const baseDayRequired = Number(document.querySelector("#day-required")?.value || 3);
  const baseNightRequired = Number(document.querySelector("#night-required")?.value || 3);
  const daysToRender = currentViewMode === "daily"
    ? weekDays.filter((day) => day.key === selectedDayKey)
    : weekDays;

  grid.innerHTML = "";
  grid.className = `schedule-grid mode-${currentViewMode}`;

  weekDays.forEach((day) => {
    const dayPeople = currentSchedule[day.key].day;
    const nightPeople = currentSchedule[day.key].night;

    if (daysToRender.some((item) => item.key === day.key)) {
      const column = document.createElement("article");
      column.className = `day-column ${day.key === selectedDayKey ? "selected" : ""}`;
      const salesDemand = demandLabel(day.sales);

      column.innerHTML = `
        <div class="day-head">
          <div class="day-head-main">
            <strong>${escapeHtml(t(day.label))}</strong>
            <span class="demand-pill ${salesDemand.toLowerCase()}">${t(salesDemand)}</span>
          </div>
          <span class="day-sales-sub">${day.sales.toLocaleString(document.documentElement.lang)}€ previstos</span>
        </div>
        ${renderShift(day.key, "day", t("Dia"), shiftHours("day", openTime, closeTime), dayPeople, baseDayRequired)}
        ${renderShift(day.key, "night", t("Noite"), shiftHours("night", openTime, closeTime), nightPeople, baseNightRequired)}
      `;
      grid.append(column);
    }
  });

  updateScheduleCoverageStatus(currentSchedule);
  refreshScheduleConflicts();
  if (window.lucide) window.lucide.createIcons();
}

function renderShift(dayKey, shiftKey, name, hours, people, required) {
  const isWeekly = currentViewMode === "weekly";
  const addOptions = scheduleAddOptions(dayKey, shiftKey);
  const addControl = `
    <div class="shift-manual-control">
      <select data-add-schedule-person="${escapeHtml(dayKey)}:${escapeHtml(shiftKey)}" aria-label="Adicionar pessoa ao turno ${escapeHtml(name)}">
        <option value="">Adicionar pessoa</option>
        ${addOptions.map((option) => `<option value="${escapeHtml(option.id)}">${escapeHtml(option.label)}</option>`).join("")}
      </select>
      <button class="icon-btn schedule-add-btn" type="button" data-add-to-schedule="${escapeHtml(dayKey)}:${escapeHtml(shiftKey)}" aria-label="Adicionar pessoa ao turno ${escapeHtml(name)}" ${addOptions.length ? "" : "disabled"}>
        <i data-lucide="user-plus"></i>
      </button>
    </div>
  `;
  const chips = people
    .map((person) => {
      const roles = splitRoles(person.role);
      const personKey = employeeScheduleKey(person);
      const roleBadges = roles
        .map((role) => `<span class="chip-role ${escapeHtml(getRoleBadgeClass(role))}">${escapeHtml(role)}</span>`)
        .join("");
      const hoursText = person.assignedHoursText || hours;
      const displayName = isWeekly ? getInitials(person.name) : person.name;
      const [fallbackStart, fallbackEnd] = hoursText.split("-");
      const start = person.assignedStart || fallbackStart || "";
      const end = person.assignedEnd || fallbackEnd || "";
      return `
          <div class="person-chip" title="${escapeHtml(person.name)} (${escapeHtml(roleLabel(person.role))}) · ${escapeHtml(hoursText)}">
          <div class="chip-main-row">
            <span class="chip-avatar">${escapeHtml(person.name.slice(0, 1).toUpperCase())}</span>
            <span class="chip-name">${escapeHtml(displayName)}</span>
            <button type="button" class="icon-btn drag-shift" draggable="true"
              data-drag-shift="${escapeHtml(dayKey)}:${escapeHtml(shiftKey)}:${escapeHtml(personKey)}"
              aria-label="${escapeHtml(document.documentElement.lang === "en" ? "Move " + person.name : "Mover " + person.name)}">⠿</button>
            <button class="icon-btn chip-remove-btn" type="button" data-remove-from-schedule="${escapeHtml(dayKey)}:${escapeHtml(shiftKey)}:${escapeHtml(personKey)}" aria-label="Remover ${escapeHtml(person.name)} deste turno">
              <i data-lucide="user-minus"></i>
            </button>
          </div>
            <span class="chip-roles">${roleBadges || `<span class="chip-role ${escapeHtml(getRoleBadgeClass(person.role))}">${escapeHtml(roleLabel(person.role))}</span>`}</span>
          <div class="chip-edit-hours">
            <input type="time" value="${escapeHtml(start)}" data-schedule-start="${escapeHtml(personKey)}" data-day="${escapeHtml(dayKey)}" data-shift="${escapeHtml(shiftKey)}" aria-label="Entrada de ${escapeHtml(person.name)}">
            <span>${t("até")}</span>
            <input type="time" value="${escapeHtml(end)}" data-schedule-end="${escapeHtml(personKey)}" data-day="${escapeHtml(dayKey)}" data-shift="${escapeHtml(shiftKey)}" aria-label="Saída de ${escapeHtml(person.name)}">
          </div>
          <div class="chip-hours-badge">${escapeHtml(hoursText)} · ${(person.assignedDuration || durationBetweenTimes(start, end)).toFixed(1)}h</div>
        </div>
      `;
    })
    .join("");

  const missing = Array.from({ length: Math.max(0, required - people.length) })
    .map(() => `<div class="person-chip missing"><i data-lucide="user-minus"></i> ${t("Por preencher")}</div>`)
    .join("");

  return `
    <div class="shift" data-shift-target="${escapeHtml(dayKey)}:${escapeHtml(shiftKey)}">
      <div class="shift-title">
        <span class="shift-name-tag">${escapeHtml(name)}</span>
        <span class="shift-meta-tag">${escapeHtml(hours)} · ${people.length}/${required}</span>
      </div>
      <div class="shift-chips-list">
        ${chips}${missing}
      </div>
      ${addControl}
    </div>
  `;
}

// Render Statistics Dashboard Page
function renderStatistics() {
  const openTime = document.querySelector("#open-time")?.value || "08:30";
  const closeTime = document.querySelector("#close-time")?.value || "23:00";
  const dayReq = Number(document.querySelector("#day-required")?.value || 3);
  const nightReq = Number(document.querySelector("#night-required")?.value || 3);
  const scheduleForStats = currentSchedule;

  let conflicts = 0;
  let totalRequired = (dayReq + nightReq) * 7;
  let totalAssigned = 0;
  let totalAvailableSlots = 0;
  const roleHoursMap = {};

  // Recalculate full week assignment and role hours
  if (scheduleForStats) {
    recalculateAssignedHoursFromSchedule(scheduleForStats);
  } else {
    assignedHours.clear();
  }

  weekDays.forEach((day) => {
    const dayPeople = scheduleForStats
      ? scheduleForStats[day.key].day
      : pickEmployees(day.key, "day", dayReq, openTime, closeTime);
    const nightPeople = scheduleForStats
      ? scheduleForStats[day.key].night
      : pickEmployees(day.key, "night", nightReq, openTime, closeTime);

    totalAssigned += (dayPeople.length + nightPeople.length);
    conflicts += Math.max(0, dayReq - dayPeople.length);
    conflicts += Math.max(0, nightReq - nightPeople.length);

    [...dayPeople, ...nightPeople].forEach((person) => {
      const roles = splitRoles(person.role);
      const roleHours = (person.assignedDuration || 7) / Math.max(1, roles.length);
      (roles.length ? roles : ["Sem cargo"]).forEach((role) => {
        roleHoursMap[role] = (roleHoursMap[role] || 0) + roleHours;
      });
    });

    employees.forEach((emp) => {
      if (isEmployeeAvailable(emp, day.key, "day", openTime, closeTime)) totalAvailableSlots++;
      if (isEmployeeAvailable(emp, day.key, "night", openTime, closeTime)) totalAvailableSlots++;
    });
  });

  // Calculate ratio
  const ratio = totalRequired > 0 ? Math.min(100, Math.round((totalAvailableSlots / totalRequired) * 100)) : 0;
  const avgSales = Math.round(weekDays.reduce((acc, d) => acc + (d.sales || 0), 0) / weekDays.length);

  // Set metric text content
  const availabilityEl = document.querySelector("#stat-availability");
  if (availabilityEl) availabilityEl.textContent = `${ratio}%`;

  const salesEl = document.querySelector("#stat-sales-avg");
  if (salesEl) salesEl.textContent = `€${avgSales.toLocaleString(document.documentElement.lang)}`;

  const coverageEl = document.querySelector("#stat-coverage");
  if (coverageEl) coverageEl.textContent = `${totalAssigned}/${totalRequired}`;

  const teamEl = document.querySelector("#stat-team-count");
  if (teamEl) teamEl.textContent = `${employees.length}`;

  const conflictsEl = document.querySelector("#stat-conflicts");
  if (conflictsEl) conflictsEl.textContent = `${conflicts}`;

  const hoursEl = document.querySelector("#stat-hours");
  if (hoursEl) hoursEl.textContent = `${openTime}-${closeTime}`;

  // Render role hours list with progress bars
  const roleList = document.querySelector("#role-hours-list");
  if (roleList) {
    roleList.innerHTML = "";
    const totalRoleHours = Object.values(roleHoursMap).reduce((a, b) => a + b, 0) || 1;

    Object.entries(roleHoursMap).forEach(([role, hours]) => {
      const pct = Math.round((hours / totalRoleHours) * 100);
      const badge = getRoleBadgeClass(role);
      const row = document.createElement("div");
      row.className = "role-stat-row";
      row.innerHTML = `
        <div class="role-stat-info">
          <span class="role-badge ${escapeHtml(badge)}">${escapeHtml(role)}</span>
          <strong>${hours.toFixed(1)}h (${pct}%)</strong>
        </div>
        <div class="role-stat-bar-bg">
          <div class="role-stat-bar-fill" style="width: ${pct}%;"></div>
        </div>
      `;
      roleList.appendChild(row);
    });
  }
}

function handleScheduleTimeEdit(event) {
  const input = event.target.closest("[data-schedule-start], [data-schedule-end]");
  if (!input || !currentSchedule) return;

  const dayKey = input.dataset.day;
  const shiftKey = input.dataset.shift;
  const employeeId = input.dataset.scheduleStart || input.dataset.scheduleEnd;
  const person = currentSchedule[dayKey]?.[shiftKey]?.find((item) => employeeScheduleKey(item) === String(employeeId));
  if (!person) return;

  const chip = input.closest(".person-chip");
  const startInput = chip?.querySelector("[data-schedule-start]");
  const endInput = chip?.querySelector("[data-schedule-end]");
  const start = startInput?.value || person.assignedStart || "09:00";
  let end = endInput?.value || person.assignedEnd || "17:00";
  let duration = durationBetweenTimes(start, end);
  const totals = getScheduleHoursByEmployeeKey(currentSchedule);
  const currentTotal = totals.get(employeeScheduleKey(person)) || 0;
  const totalWithoutCurrentShift = Math.max(0, currentTotal - (person.assignedDuration || 0));
  const maxAllowedDuration = getWeeklyHoursTarget(person) - totalWithoutCurrentShift;

  if (duration > maxAllowedDuration + 0.01) {
    if (maxAllowedDuration < MIN_ASSIGNABLE_HOURS) {
      if (startInput) startInput.value = person.assignedStart || start;
      if (endInput) endInput.value = person.assignedEnd || end;
      return;
    }
    duration = Math.max(MIN_ASSIGNABLE_HOURS, maxAllowedDuration);
    end = minutesToTime(timeToMinutes(start) + duration * 60);
    if (endInput) endInput.value = end;
  }

  person.assignedStart = start;
  person.assignedEnd = end;
  person.assignedDuration = duration;
  person.assignedHoursText = `${start}-${end}`;
  recalculateAssignedHoursFromSchedule(currentSchedule);

  const badge = chip?.querySelector(".chip-hours-badge");
  if (badge) badge.textContent = `${person.assignedHoursText} · ${duration.toFixed(1)}h`;
  updateScheduleCoverageStatus(currentSchedule);
  refreshScheduleConflicts();
  renderStatistics();
}

function moveScheduleAssignment(source, target) {
  const [fromDay, fromShift, personId] = source.split(":");
  const [toDay, toShift] = target.split(":");
  if (!currentSchedule || (fromDay === toDay && fromShift === toShift)) return;
  const previous = currentSchedule[fromDay]?.[fromShift];
  const next = currentSchedule[toDay]?.[toShift];
  const index = previous?.findIndex((person) => String(person.id) === personId);
  const employee = employees.find(({ id }) => String(id) === personId);
  if (!employee || !next || !Number.isInteger(index) || index < 0) return;

  const [old] = previous.splice(index, 1);
  const rules = schedulingRules();
  const totals = getScheduleHoursByEmployeeKey(currentSchedule);
  const assignment = createShiftAssignment(employee, toDay, toShift, rules.openTime, rules.closeTime, totals);
  if (assignment) {
    next.push(assignment);
    const conflict = scheduleConflicts(scheduleRows(), employees, rules).some(({ row }) => row.employeeId === personId);
    if (!conflict) {
      recalculateAssignedHoursFromSchedule(currentSchedule);
      renderCurrentSchedule();
      renderStatistics();
      return;
    }
    next.pop();
  }
  previous.splice(index, 0, old);
  document.querySelector("#schedule-feedback").textContent = document.documentElement.lang === "en"
    ? "This move conflicts with availability, rest or hour limits."
    : "A mudança entra em conflito com a disponibilidade, o descanso ou os limites de horas.";
}

function handleScheduleClick(event) {
  const moveButton = event.target.closest("[data-drag-shift]");
  if (moveButton) {
    const source = moveButton.dataset.dragShift;
    const dialog = document.querySelector("#move-shift");
    const destinations = document.querySelector("#move-shift-destination");
    const [day, shift] = source.split(":");
    destinations.replaceChildren(...weekDays.flatMap(({ key, label }) => ["day", "night"]
      .filter((slot) => key !== day || slot !== shift)
      .map((slot) => new Option(`${t(label)} · ${t(slot === "day" ? "Dia" : "Noite")}`, key + ":" + slot))));
    dialog.dataset.source = source;
    dialog.showModal();
    destinations.focus();
    return;
  }

  const removeBtn = event.target.closest("[data-remove-from-schedule]");
  if (removeBtn) {
    const [dayKey, shiftKey, employeeId] = removeBtn.dataset.removeFromSchedule.split(":");
    removeEmployeeFromSchedule(dayKey, shiftKey, employeeId);
    return;
  }

  const addBtn = event.target.closest("[data-add-to-schedule]");
  if (addBtn) {
    const [dayKey, shiftKey] = addBtn.dataset.addToSchedule.split(":");
    const select = addBtn.closest(".shift")?.querySelector(`[data-add-schedule-person="${dayKey}:${shiftKey}"]`);
    addEmployeeToSchedule(dayKey, shiftKey, select?.value || "");
  }
}

// View Mode Toggle Handler
document.querySelectorAll("#view-mode-toggle .view-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#view-mode-toggle .view-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    currentViewMode = btn.dataset.view;

    const selectorBar = document.querySelector("#mobile-day-selector");
    if (selectorBar) {
      selectorBar.style.display = currentViewMode === "daily" ? "flex" : "none";
    }

    if (currentSchedule) {
      renderCurrentSchedule();
    } else {
      generateSchedule();
    }
  });
});

// Dock Navigation Click Handler
document.querySelectorAll(".dock-item").forEach((link) => {
  link.addEventListener("click", (e) => {
    e.preventDefault();
    const page = link.dataset.page || link.getAttribute("href");
    switchPage(page);
  });
});

// Event Listeners Setup
document.querySelector("#generate-schedule")?.addEventListener("click", generateSchedule);
document.querySelector("#publish-schedule").addEventListener("click", publishSchedule);
document.querySelector("#schedule-pdf").addEventListener("click", printSchedule);
document.querySelector("#schedule-xlsx").addEventListener("click", exportSchedule);
if (demoMode) {
  document.querySelector("#demo-banner").hidden = false;
  document.querySelector("#schedule-xlsx").hidden = true;
  for (const id of ["#login-email", "#login-password"]) {
    const field = document.querySelector(id);
    field.required = false;
    field.closest("label").hidden = true;
  }
  const submit = document.querySelector(".login-submit");
  submit.setAttribute("aria-label", "Entrar na demonstração");

}
for (const id of ["#schedule-week", "#employee-week"]) {
  const field = document.querySelector(id);
  field.value = initialWeek();
  field.addEventListener("change", () => {
    if (!field.value) return;
    field.value = weekMonday(field.value);
    if (id === "#schedule-week") generateSchedule();
    loadPublications();
  });
}
for (const selector of ["#min-rest", "#max-weekly", "#max-shift"]) {
  document.querySelector(selector).addEventListener("change", generateSchedule);
}
document.querySelector("#calendar-form").addEventListener("submit", saveCalendarException);
document.querySelector("#exception-kind").addEventListener("change", (event) => {
  const holiday = event.currentTarget.value === "holiday";
  document.querySelector("#exception-employee-field").hidden = holiday;
  document.querySelector("#exception-employee").required = !holiday;
});
document.querySelector("#clear-schedule")?.addEventListener("click", clearSchedule);
document.querySelector("#add-employee")?.addEventListener("click", () => openEmployeeModal());
document.querySelector("#save-sales-week")?.addEventListener("click", registerSalesWeek);
document.querySelector("#apply-sales-suggestion")?.addEventListener("click", applySalesSuggestion);
document.querySelector("#login-form")?.addEventListener("submit", handleLogin);
document.querySelector("#logout-button")?.addEventListener("click", logout);
window.addEventListener("relleno-session-expired", () => {
  showSession(null);
  clearEstablishmentData();
  document.querySelector("#login-error").textContent = t("A sessão expirou. Volte a entrar.");
});
document.querySelector("#establishment-select").addEventListener("change", async (event) => {
  const select = event.currentTarget;
  const selected = establishments.find(({ id }) => id === select.value);
  if (!selected || selected.id === activeEstablishment?.id) return;
  select.disabled = true;
  activeEstablishment = selected;
  showSession({ establishments });
  try {
    await loadEstablishment();
  } finally {
    select.disabled = false;
  }
});

document.querySelector("#modal-close")?.addEventListener("click", closeEmployeeModal);
document.querySelector("#modal-cancel")?.addEventListener("click", closeEmployeeModal);
document.querySelector("#employee-form")?.addEventListener("submit", handleEmployeeFormSubmit);
document.querySelector("#schedule-grid")?.addEventListener("input", handleScheduleTimeEdit);
document.querySelector("#schedule-grid")?.addEventListener("click", handleScheduleClick);
const scheduleGrid = document.querySelector("#schedule-grid");
let draggedShift = null;
scheduleGrid.addEventListener("dragstart", (event) => {
  draggedShift = event.target.closest("[data-drag-shift]")?.dataset.dragShift;
  if (!draggedShift) return;
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", "relleno-shift");
});
scheduleGrid.addEventListener("dragover", (event) => {
  if (!draggedShift || !event.target.closest("[data-shift-target]")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
});
scheduleGrid.addEventListener("drop", (event) => {
  const target = event.target.closest("[data-shift-target]")?.dataset.shiftTarget;
  if (!draggedShift || !target) return;
  event.preventDefault();
  moveScheduleAssignment(draggedShift, target);
  draggedShift = null;
});
scheduleGrid.addEventListener("dragend", () => { draggedShift = null; });
const moveDialog = document.querySelector("#move-shift");
moveDialog.addEventListener("close", () => {
  if (moveDialog.returnValue === "move") {
    moveScheduleAssignment(moveDialog.dataset.source, document.querySelector("#move-shift-destination").value);
  }
  moveDialog.returnValue = "";
});


// Rule input changes update schedule & stats in real time
document.querySelector("#open-time")?.addEventListener("input", () => { generateSchedule(); renderStatistics(); });
document.querySelector("#close-time")?.addEventListener("input", () => { generateSchedule(); renderStatistics(); });
document.querySelector("#day-required")?.addEventListener("input", () => { generateSchedule(); renderStatistics(); });
document.querySelector("#night-required")?.addEventListener("input", () => { generateSchedule(); renderStatistics(); });

document.querySelector("#team-grid")?.addEventListener("click", async (event) => {
  const removeBtn = event.target.closest("[data-remove-employee]");
  if (removeBtn) {
    const id = removeBtn.dataset.removeEmployee;
    const employee = employees.find(e => String(e.id) === String(id));
    if (!employee) return;

    if (confirm(`Tem a certeza que deseja remover ${employee.name}?`)) {
      try {
        const response = await apiFetch(`/employees?id=${encodeURIComponent(employee.id)}`, { method: "DELETE" });
        if (!response.ok) throw new Error(await readApiError(response));
        await loadEmployees();
      } catch (err) {
        console.error("Erro ao remover colaborador:", err);
        alert(`Erro ao remover colaborador: ${err.message}`);
      }
    }
    return;
  }

  const editBtn = event.target.closest("[data-edit-employee]");
  if (editBtn) {
    const id = editBtn.dataset.editEmployee;
    const employee = employees.find(e => String(e.id) === String(id));
    if (employee) {
      openEmployeeModal(employee);
    }
  }
});

// App Initialization
(async function init() {
  initializePreferences(() => {
    renderSales();
    renderTeam();
    renderMobileDaySelector();
    if (currentSchedule) renderCurrentSchedule();
    if (activeEstablishment?.role === "manager") loadCalendar();
    loadPublications();
  });
  const hash = window.location.hash.replace("#", "");
  if (hash) {
    switchPage(hash);
  } else {
    switchPage("escala");
  }

  const selectorBar = document.querySelector("#mobile-day-selector");
  if (selectorBar) {
    selectorBar.style.display = currentViewMode === "daily" ? "flex" : "none";
  }

  renderSales();
  renderTeam();
  renderMobileDaySelector();
  generateSchedule();
  try {
    if (showSession(await fetchSession())) await loadEstablishment({ migrate: true });
  } catch {
    document.querySelector("#login-error").textContent = t("Não foi possível contactar o servidor. Verifique a ligação.");
  }

  if (window.lucide) {
    window.lucide.createIcons();
  }
})();
