export const WEEK_DAYS = ["seg", "ter", "qua", "qui", "sex", "sab", "dom"];
const SHIFTS = ["day", "night"];
const DAY_MINUTES = 1440;
const MINIMUM_SHIFT = 30;

export function minutes(time) {
  const [hours, remainder] = time.split(":").map(Number);
  return hours * 60 + remainder;
}

export function asTime(total) {
  const value = ((total % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  return [Math.floor(value / 60), value % 60].map((part) => String(part).padStart(2, "0")).join(":");
}

function endMinutes(start, end) {
  return end < start ? end + DAY_MINUTES : end;
}

export function shiftWindow(shift, rules) {
  const opens = minutes(rules.openTime);
  const closes = endMinutes(opens, minutes(rules.closeTime));
  if (shift === "day") return { start: opens, end: Math.min(closes, minutes("16:00")) };
  return { start: Math.max(opens, closes - 480), end: closes };
}

function windows(employee, dateIndex, shift, rules) {
  const availability = employee.availability?.[WEEK_DAYS[dateIndex]];
  if (!availability || rules.holidays?.has(dateIndex) || rules.unavailable?.get(employee.id)?.has(dateIndex))
    return [];
  const hours = shiftWindow(shift, rules);
  const custom = !Array.isArray(availability) && availability.custom;
  const intervals =
    custom &&
    (availability.intervals?.length
      ? availability.intervals
      : availability.start && availability.end
        ? [{ start: availability.start, end: availability.end }]
        : []);
  if (!custom) {
    const shifts = Array.isArray(availability) ? availability : availability.shifts;
    return shifts?.includes(shift) && hours.end - hours.start >= MINIMUM_SHIFT ? [hours] : [];
  }
  return intervals
    .map(({ start, end }) => {
      const first = minutes(start);
      return {
        start: Math.max(hours.start, first),
        end: Math.min(hours.end, endMinutes(first, minutes(end))),
      };
    })
    .filter(({ start, end }) => end - start >= MINIMUM_SHIFT);
}

function weeklyLimit(employee, rules) {
  return Math.round(Math.min(Number(employee.maxHours), rules.maxWeeklyHours) * 60);
}

function availableAssignment(slot, employee, windowsForSlot, previous, assigned, rules) {
  if (previous.some((item) => item.day === slot.day)) return null;
  const durationCap = Math.min(weeklyLimit(employee, rules) - assigned, Math.round(rules.maxShiftHours * 60));
  if (!Number.isFinite(durationCap) || durationCap < MINIMUM_SHIFT) return null;
  const offset = slot.day * DAY_MINUTES;
  const rest = rules.minRestHours * 60;
  let best = null;
  for (const window of windowsForSlot) {
    let start = window.start + offset;
    let end = window.end + offset;

    for (const other of previous) {
      if (other.day < slot.day) start = Math.max(start, other.end + rest);
      else end = Math.min(end, other.start - rest);
    }
    end = Math.min(end, start + durationCap);
    if (end - start < MINIMUM_SHIFT || (best && end - start <= best.end - best.start)) continue;
    best = { start, end, day: slot.day };
  }
  return best;
}

export function generateWeeklySchedule(employees, rules) {
  const schedule = Object.fromEntries(WEEK_DAYS.map((day) => [day, { day: [], night: [] }]));
  const states = employees.map((employee) => ({ employee, assigned: 0, shifts: [], opportunities: 0 }));
  const slots = WEEK_DAYS.flatMap((day, index) =>
    SHIFTS.map((shift) => ({
      day: index,
      shift,
      people: schedule[day][shift],
      candidates: states
        .map((state) => ({ state, windows: windows(state.employee, index, shift, rules) }))
        .filter((candidate) => candidate.windows.length),
    })),
  );
  for (const slot of slots) for (const { state } of slot.candidates) state.opportunities += 1;
  slots.sort(
    (a, b) => a.candidates.length - b.candidates.length || a.day - b.day || a.shift.localeCompare(b.shift),
  );

  function fill(slot, candidates = slot.candidates) {
    let winner = null;
    for (const { state, windows: available } of candidates) {
      const match = availableAssignment(slot, state.employee, available, state.shifts, state.assigned, rules);
      if (!match) continue;
      const duration = match.end - match.start;
      const target = weeklyLimit(state.employee, rules);
      const score = (1 - state.assigned / target) * 500 + duration / 4 + 30 / state.opportunities;
      if (!winner || score > winner.score) {
        winner = { state, match, duration, score };
      }
    }
    if (!winner) return false;
    const { state, match, duration } = winner;
    state.shifts.push(match);
    state.assigned += duration;
    const start = asTime(match.start);
    const end = asTime(match.end);
    slot.people.push({
      ...state.employee,
      assignedStart: start,
      assignedEnd: end,
      assignedDuration: duration / 60,
      assignedHoursText: `${start}-${end}`,
    });
    return true;
  }

  for (const slot of slots) {
    while (slot.people.length < rules.required[slot.shift] && fill(slot)) {
      // Fill the least flexible shifts first.
    }
  }

  // Existing behavior uses spare shifts to meet remaining weekly targets.
  let progress;
  do {
    progress = false;
    for (const slot of [...slots].sort((a, b) => a.people.length - b.people.length)) {
      if (fill(slot)) progress = true;
    }
  } while (progress);

  return schedule;
}

export function scheduleConflicts(rows, employees, rules) {
  const people = new Map(employees.map((employee) => [employee.id, employee]));
  const assignments = new Map();
  const conflicts = [];
  for (const row of rows) {
    const employee = people.get(row.employeeId);
    if (!employee) {
      conflicts.push({ code: "employee", row });
      continue;
    }
    const start = minutes(row.start);
    const end = endMinutes(start, minutes(row.end));
    const duration = end - start;
    if (duration < MINIMUM_SHIFT || duration > rules.maxShiftHours * 60)
      conflicts.push({ code: "duration", row });
    if (
      !windows(employee, row.day, row.shift, rules).some(
        (window) => start >= window.start && end <= window.end,
      )
    ) {
      // After-midnight times in an overnight slot belong to the same operational day.
      const offset = start < shiftWindow(row.shift, rules).start ? DAY_MINUTES : 0;
      const overnight =
        offset > 0 &&
        windows(employee, row.day, row.shift, rules).some(
          (window) => start + offset >= window.start && end + offset <= window.end,
        );
      if (!overnight) conflicts.push({ code: "availability", row });
    }
    const offset = row.day * DAY_MINUTES + (start < shiftWindow(row.shift, rules).start ? DAY_MINUTES : 0);
    const earlier = assignments.get(row.employeeId) || [];
    earlier.push({ row, start: start + offset, end: end + offset, duration });
    assignments.set(row.employeeId, earlier);
  }
  for (const [id, shifts] of assignments) {
    shifts.sort((a, b) => a.start - b.start);
    let minutesWorked = 0;
    for (let index = 0; index < shifts.length; index += 1) {
      const current = shifts[index];
      const previous = shifts[index - 1];
      if (
        previous &&
        (previous.row.day === current.row.day || current.start - previous.end < rules.minRestHours * 60)
      ) {
        conflicts.push({ code: "rest", row: current.row });
      }
      minutesWorked += current.duration;
    }
    if (minutesWorked > weeklyLimit(people.get(id), rules))
      conflicts.push({ code: "weekly", row: shifts[0].row });
  }
  return conflicts;
}

export function dateForDay(weekStart, offset) {
  const date = new Date(weekStart + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export function weekMonday(date) {
  const day = new Date(date + "T12:00:00Z").getUTCDay();
  return dateForDay(date, -((day + 6) % 7));
}

export function calendarBlocks(weekStart, exceptions) {
  const holidays = new Set();
  const unavailable = new Map();
  for (const exception of exceptions) {
    for (let day = 0; day < WEEK_DAYS.length; day += 1) {
      const date = dateForDay(weekStart, day);
      if (date < exception.starts_on || date > exception.ends_on) continue;
      if (!exception.employee_id) {
        holidays.add(day);
      } else {
        const dates = unavailable.get(exception.employee_id) || new Set();
        dates.add(day);
        unavailable.set(exception.employee_id, dates);
      }
    }
  }
  return { holidays, unavailable };
}
