const { ApiError } = require("./_http");

const DAYS = ["seg", "ter", "qua", "qui", "sex", "sab", "dom"];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateId(value) {
  if (typeof value !== "string" || !UUID.test(value)) throw new ApiError(400, "Invalid record ID");
  return value.toLowerCase();
}

function validateTimes(start, end) {
  if (
    typeof start !== "string" ||
    typeof end !== "string" ||
    !TIME.test(start) ||
    !TIME.test(end) ||
    start === end
  ) {
    throw new ApiError(400, "Invalid availability times");
  }
  return { start, end };
}

function validateDay(value = {}) {
  const day = Array.isArray(value) ? { shifts: value } : value;
  if (!isRecord(day)) throw new ApiError(400, "Invalid day availability");
  const { shifts = [], custom = false, start = "09:00", end = "17:00", intervals = [] } = day;
  if (
    !Array.isArray(shifts) ||
    shifts.some((shift) => shift !== "day" && shift !== "night") ||
    typeof custom !== "boolean" ||
    !Array.isArray(intervals) ||
    intervals.length > 6
  ) {
    throw new ApiError(400, "Invalid day availability");
  }
  const times = validateTimes(start, end);
  const ranges = intervals.map((range) => validateTimes(range?.start, range?.end));
  return { shifts: [...new Set(shifts)], custom, ...times, intervals: custom ? ranges : [] };
}

function validateEmployee(body) {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const roles =
    typeof body.role === "string"
      ? body.role
          .split(",")
          .map((role) => role.trim())
          .filter(Boolean)
      : [];
  const role = [...new Set(roles)].join(", ");
  const hours = body.maxHours ?? body.max_hours;
  const availability = body.availability ?? {};
  if (name.length < 2 || name.length > 80) throw new ApiError(400, "Employee name must have 2–80 characters");
  if (role.length < 2 || role.length > 160 || roles.length > 8 || roles.some((item) => item.length > 40)) {
    throw new ApiError(400, "Invalid employee roles");
  }
  if (!Number.isInteger(hours) || hours < 1 || hours > 60)
    throw new ApiError(400, "Weekly hours must be an integer from 1 to 60");
  if (!isRecord(availability) || Object.keys(availability).some((day) => !DAYS.includes(day))) {
    throw new ApiError(400, "Invalid weekly availability");
  }
  return {
    name,
    role,
    max_hours: hours,
    availability: Object.fromEntries(DAYS.map((day) => [day, validateDay(availability[day])])),
  };
}

function validateSales(body) {
  if (!isRecord(body.sales) || Object.keys(body.sales).length !== DAYS.length) {
    throw new ApiError(400, "Sales for all seven days are required");
  }
  return Object.fromEntries(
    DAYS.map((day) => {
      const amount = body.sales[day];
      if (!Number.isFinite(amount) || amount < 0 || amount > 1000000)
        throw new ApiError(400, "Invalid sales value");
      return [day, Math.round(amount)];
    }),
  );
}

function validateLogin(body) {
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+$/.test(email) ||
    password.length === 0 ||
    password.length > 256
  ) {
    throw new ApiError(400, "Invalid credentials");
  }
  return { email, password };
}

module.exports = { validateEmployee, validateId, validateLogin, validateSales };
