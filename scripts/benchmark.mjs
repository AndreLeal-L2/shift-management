import { performance } from "node:perf_hooks";
import { generateWeeklySchedule, WEEK_DAYS } from "../shared/scheduling.mjs";

const rules = {
  openTime: "08:30",
  closeTime: "23:00",
  minRestHours: 11,
  maxShiftHours: 8,
  maxWeeklyHours: 40,
  required: { day: 5, night: 5 },
};
for (const size of [25, 100, 250]) {
  const employees = Array.from({ length: size }, (_, index) => ({
    id: String(index),
    maxHours: index % 3 === 0 ? 24 : 40,
    availability: Object.fromEntries(
      WEEK_DAYS.map((day, offset) => [day, (offset + index) % 4 === 0 ? ["day"] : ["day", "night"]]),
    ),
  }));
  generateWeeklySchedule(employees, rules);
  const runs = Array.from({ length: 10 }, () => {
    const start = performance.now();
    generateWeeklySchedule(employees, rules);
    return performance.now() - start;
  }).sort((a, b) => a - b);
  console.log(
    `${size} employees: median ${((runs[4] + runs[5]) / 2).toFixed(2)} ms, max ${runs[9].toFixed(2)} ms`,
  );
}
