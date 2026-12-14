const { ApiError, handleRoute, readJson } = require("./_http");
const { requireMembership, requireManager } = require("./_security");
const { validateId } = require("./_validation");
const { validateWeek, validatePublication } = require("./_schedules");

const PUBLICATION_COLUMNS = "id,week_start,revision,published_at";
const SHIFT_COLUMNS = "employee_id,employee_name,day_index,slot,starts_at,ends_at";

module.exports = handleRoute(["GET", "POST", "PUT"], async (req, res) => {
  const query = new URL(req.url, "http://localhost").searchParams;
  if (req.method === "GET") {
    const { user, supabase, establishment } = await requireMembership(req);
    const week = validateWeek(query.get("week"));
    const publications = await supabase
      .from("schedule_publications")
      .select(PUBLICATION_COLUMNS)
      .eq("establishment_id", establishment.id)
      .eq("week_start", week)
      .order("revision", { ascending: false })
      .limit(25);
    if (publications.error) throw publications.error;
    const requested = query.get("id");
    const history = publications.data;
    const publication =
      requested && establishment.role === "manager"
        ? history.find(({ id }) => id === validateId(requested))
        : history[0];
    if (!publication)
      return res.status(200).json({ publication: null, shifts: [], history: [], unread: false });
    const shifts = await supabase
      .from("published_shifts")
      .select(SHIFT_COLUMNS)
      .eq("publication_id", publication.id)
      .eq("establishment_id", establishment.id)
      .order("day_index")
      .order("starts_at");
    if (shifts.error) throw shifts.error;
    const receipt = await supabase
      .from("schedule_receipts")
      .select("publication_id")
      .eq("publication_id", publication.id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (receipt.error) throw receipt.error;
    return res.status(200).json({
      publication,
      shifts: shifts.data,
      history: establishment.role === "manager" ? history : [],
      unread: establishment.role === "employee" && !receipt.data,
    });
  }

  if (req.method === "PUT") {
    const { user, supabase, establishment } = await requireMembership(req);
    const id = validateId((await readJson(req)).publicationId);
    const publication = await supabase
      .from("schedule_publications")
      .select("id")
      .eq("id", id)
      .eq("establishment_id", establishment.id)
      .maybeSingle();
    if (publication.error) throw publication.error;
    if (!publication.data) throw new ApiError(404, "Schedule not found");
    const { error } = await supabase.from("schedule_receipts").upsert(
      { publication_id: id, user_id: user.id },
      {
        onConflict: "publication_id,user_id",
        ignoreDuplicates: true,
      },
    );
    if (error) throw error;
    return res.status(204).end();
  }

  const { supabase, establishment } = await requireManager(req);
  const { weekStart, shifts, rules } = validatePublication(await readJson(req, 128 * 1024));
  const { calendarBlocks, dateForDay, scheduleConflicts } = await import("../shared/scheduling.mjs");
  const [employees, exceptions] = await Promise.all([
    supabase.from("employees").select("id,max_hours,availability").eq("owner_id", establishment.id),
    supabase
      .from("calendar_exceptions")
      .select("employee_id,starts_on,ends_on")
      .eq("establishment_id", establishment.id)
      .lte("starts_on", dateForDay(weekStart, 6))
      .gte("ends_on", weekStart),
  ]);
  if (employees.error) throw employees.error;
  if (exceptions.error) throw exceptions.error;
  const team = employees.data.map((employee) => ({ ...employee, maxHours: employee.max_hours }));
  const conflicts = scheduleConflicts(shifts, team, {
    ...rules,
    ...calendarBlocks(weekStart, exceptions.data),
  });
  if (conflicts.length) {
    return res
      .status(422)
      .json({ error: "Schedule conflicts with availability, rest or working-hour limits", conflicts });
  }

  const batch = shifts.map((shift) => ({
    employee_id: shift.employeeId,
    day_index: shift.day,
    slot: shift.shift,
    starts_at: shift.start,
    ends_at: shift.end,
  }));
  const { data, error } = await supabase.rpc("publish_schedule", {
    p_establishment: establishment.id,
    p_week: weekStart,
    p_rules: rules,
    p_shifts: batch,
  });
  if (error) throw error;
  return res.status(201).json({ id: data });
});
