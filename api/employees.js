const { ApiError, handleRoute, readJson } = require("./_http");
const { requireManager } = require("./_security");
const { validateEmployee, validateId } = require("./_validation");

const COLUMNS = "id,name,role,max_hours,availability";

module.exports = handleRoute(["GET", "POST", "PUT", "DELETE"], async (req, res) => {
  const { supabase, establishment } = await requireManager(req);
  const employees = supabase.from("employees");

  if (req.method === "GET") {
    const { data, error } = await employees.select(COLUMNS).eq("owner_id", establishment.id).order("name");
    if (error) throw error;
    return res.status(200).json(data);
  }

  if (req.method === "POST") {
    const employee = validateEmployee(await readJson(req));
    const { data, error } = await employees
      .insert({ ...employee, owner_id: establishment.id })
      .select(COLUMNS)
      .single();
    if (error) throw error;
    return res.status(201).json(data);
  }

  if (req.method === "PUT") {
    const body = await readJson(req);
    const id = validateId(body.id);
    const employee = validateEmployee(body);
    const { data, error } = await employees
      .update({ ...employee, updated_at: new Date().toISOString() })
      .eq("owner_id", establishment.id)
      .eq("id", id)
      .select(COLUMNS)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new ApiError(404, "Employee not found");
    return res.status(200).json(data);
  }

  const id = validateId(new URL(req.url, "http://localhost").searchParams.get("id"));
  const { error } = await employees.delete().eq("owner_id", establishment.id).eq("id", id);
  if (error) throw error;
  return res.status(204).end();
});
