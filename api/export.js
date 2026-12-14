const { handleRoute, readJson, ApiError } = require("./_http");
const { requireManager } = require("./_security");
const { validatePublication } = require("./_schedules");
const { scheduleWorkbook } = require("../shared/workbook.cjs");

module.exports = handleRoute(["POST"], async (req, res) => {
  const { supabase, establishment } = await requireManager(req);
  const body = await readJson(req, 128 * 1024);
  const { weekStart, shifts } = validatePublication(body);
  const { dateForDay } = await import("../shared/scheduling.mjs");
  const { data: employees, error } = await supabase
    .from("employees")
    .select("id,name")
    .eq("owner_id", establishment.id);
  if (error) throw error;
  const names = new Map(employees.map(({ id, name }) => [id, name]));
  if (shifts.some(({ employeeId }) => !names.has(employeeId)))
    throw new ApiError(400, "Invalid employee in schedule");
  const english = body.language === "en";
  const headers = english
    ? ["Employee", "Date", "Shift", "Start", "End"]
    : ["Colaborador", "Data", "Turno", "Entrada", "Saída"];
  const rows = shifts.map(({ employeeId, day, shift, start, end }) => [
    names.get(employeeId),
    dateForDay(weekStart, day),
    shift === "day" ? (english ? "Day" : "Dia") : english ? "Night" : "Noite",
    start,
    end,
  ]);
  const workbook = scheduleWorkbook({ name: establishment.name, week: weekStart, headers, rows });
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="schedule-${weekStart}.xlsx"`);
  return res.status(200).end(workbook);
});
