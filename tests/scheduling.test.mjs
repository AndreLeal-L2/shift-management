import { describe, expect, it } from "vitest";
import {
  calendarBlocks,
  dateForDay,
  generateWeeklySchedule,
  scheduleConflicts,
  WEEK_DAYS,
} from "../shared/scheduling.mjs";

const rules = {
  openTime: "08:30",
  closeTime: "23:00",
  minRestHours: 11,
  maxShiftHours: 8,
  maxWeeklyHours: 40,
  required: { day: 2, night: 2 },
};
const team = Array.from({ length: 10 }, (_, index) => ({
  id: String(index),
  maxHours: 40,
  availability: Object.fromEntries(WEEK_DAYS.map((day) => [day, ["day", "night"]])),
}));

function assignments(schedule) {
  return WEEK_DAYS.flatMap((day, index) =>
    ["day", "night"].flatMap((shift) =>
      schedule[day][shift].map((person) => ({
        employeeId: person.id,
        day: index,
        shift,
        start: person.assignedStart,
        end: person.assignedEnd,
      })),
    ),
  );
}

describe("weekly schedule", () => {
  it("meets feasible coverage without violating rest, weekly hours or availability", () => {
    const schedule = generateWeeklySchedule(team, rules);
    for (const day of WEEK_DAYS) {
      expect(schedule[day].day.length).toBeGreaterThanOrEqual(2);
      expect(schedule[day].night.length).toBeGreaterThanOrEqual(2);
    }
    expect(scheduleConflicts(assignments(schedule), team, rules)).toEqual([]);
  });

  it("blocks leave and establishment closure while retaining other availability", () => {
    const exceptions = [
      { employee_id: "0", starts_on: "2026-12-14", ends_on: "2026-12-18" },
      { employee_id: null, starts_on: "2026-12-18", ends_on: "2026-12-18" },
    ];
    const config = { ...rules, ...calendarBlocks("2026-12-14", exceptions) };
    const generated = assignments(generateWeeklySchedule(team, config));
    expect(generated.some((row) => row.day === 4)).toBe(false);
    expect(generated.some((row) => row.day < 4 && row.employeeId === "0")).toBe(false);
    expect(scheduleConflicts(generated, team, config)).toEqual([]);
  });

  it("detects manual conflicts and supports overnight intervals", () => {
    const overnightRules = { ...rules, closeTime: "01:00" };
    const shifts = [
      { employeeId: "0", day: 0, shift: "night", start: "17:00", end: "01:00" },
      { employeeId: "0", day: 1, shift: "day", start: "08:30", end: "16:00" },
      { employeeId: "0", day: 2, shift: "day", start: "07:00", end: "08:00" },
    ];
    expect(scheduleConflicts(shifts, team, overnightRules).map(({ code }) => code)).toEqual([
      "availability",
      "rest",
    ]);
    expect(dateForDay("2026-12-28", 6)).toBe("2027-01-03");
  });
});
