const { ApiError, handleRoute, readJson } = require("./_http");
const { requireManager } = require("./_security");
const { validateId } = require("./_validation");
const { validateDate } = require("./_schedules");

const FIELDS = "id,employee_id,kind,starts_on,ends_on,label";

module.exports = handleRoute(["GET", "POST", "DELETE"], async (req, res) => {
  const { supabase, establishment } = await requireManager(req);
  const exceptions = supabase.from("calendar_exceptions");
  const query = new URL(req.url, "http://localhost").searchParams;
  if (req.method === "GET") {
    const { data, error } = await exceptions
      .select(FIELDS)
      .eq("establishment_id", establishment.id)
      .order("starts_on", { ascending: false })
      .limit(500);
    if (error) throw error;
    return res.status(200).json(data);
  }
  if (req.method === "DELETE") {
    const id = validateId(query.get("id"));
    const { error } = await exceptions.delete().eq("establishment_id", establishment.id).eq("id", id);
    if (error) throw error;
    return res.status(204).end();
  }

  const body = await readJson(req);
  const startsOn = validateDate(body.startsOn);
  const endsOn = validateDate(body.endsOn);
  const label = typeof body.label === "string" ? body.label.trim() : "";
  if (
    startsOn > endsOn ||
    Date.parse(endsOn) - Date.parse(startsOn) > 366 * 86400000 ||
    label.length < 1 ||
    label.length > 120 ||
    !["vacation", "absence", "holiday"].includes(body.kind)
  ) {
    throw new ApiError(400, "Invalid calendar exception");
  }
  const employeeId = body.kind === "holiday" ? null : validateId(body.employeeId);
  if (employeeId) {
    const { data, error } = await supabase
      .from("employees")
      .select("id")
      .eq("owner_id", establishment.id)
      .eq("id", employeeId)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new ApiError(404, "Employee not found");
  }
  const { data, error } = await exceptions
    .insert({
      establishment_id: establishment.id,
      employee_id: employeeId,
      kind: body.kind,
      starts_on: startsOn,
      ends_on: endsOn,
      label,
    })
    .select(FIELDS)
    .single();
  if (error) throw error;
  return res.status(201).json(data);
});
