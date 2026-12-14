const { ApiError } = require("./_http");
const { validateId } = require("./_validation");

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
function validateDate(value) {
  const stamp = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value) : NaN;
  if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== value) {
    throw new ApiError(400, "Invalid date");
  }
  return value;
}

function validateWeek(value) {
  const date = validateDate(value);
  if (new Date(date + "T12:00:00Z").getUTCDay() !== 1) throw new ApiError(400, "Week must start on Monday");
  return date;
}

function isTime(value) {
  return typeof value === "string" && TIME.test(value);
}

function validatePublication(body) {
  const weekStart = validateWeek(body.weekStart);
  const rules = body.rules;
  if (
    !rules ||
    !isTime(rules.openTime) ||
    !isTime(rules.closeTime) ||
    rules.openTime === rules.closeTime ||
    !Number.isInteger(rules.minRestHours) ||
    rules.minRestHours < 1 ||
    rules.minRestHours > 24 ||
    !Number.isInteger(rules.maxShiftHours) ||
    rules.maxShiftHours < 1 ||
    rules.maxShiftHours > 16 ||
    !Number.isInteger(rules.maxWeeklyHours) ||
    rules.maxWeeklyHours < 1 ||
    rules.maxWeeklyHours > 60
  ) {
    throw new ApiError(400, "Invalid scheduling rules");
  }
  if (!Array.isArray(body.shifts) || body.shifts.length > 500) throw new ApiError(400, "Invalid shift list");
  const shifts = body.shifts.map((shift) => {
    if (
      !shift ||
      !Number.isInteger(shift.day) ||
      shift.day < 0 ||
      shift.day > 6 ||
      !["day", "night"].includes(shift.shift) ||
      !isTime(shift.start) ||
      !isTime(shift.end) ||
      shift.start === shift.end
    ) {
      throw new ApiError(400, "Invalid shift");
    }
    return {
      day: shift.day,
      shift: shift.shift,
      start: shift.start,
      end: shift.end,
      employeeId: validateId(shift.employeeId),
    };
  });
  const cleanRules = {
    openTime: rules.openTime,
    closeTime: rules.closeTime,
    minRestHours: rules.minRestHours,
    maxShiftHours: rules.maxShiftHours,
    maxWeeklyHours: rules.maxWeeklyHours,
  };
  return { weekStart, shifts, rules: cleanRules };
}

module.exports = { validateDate, validateWeek, validatePublication };
