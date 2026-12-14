const { handleRoute, readJson } = require("./_http");
const { requireManager } = require("./_security");
const { validateSales } = require("./_validation");

const COLUMNS = "id,recorded_at,sales";

module.exports = handleRoute(["GET", "POST"], async (req, res) => {
  const { supabase, establishment } = await requireManager(req);
  const history = supabase.from("sales_history");
  if (req.method === "GET") {
    const { data, error } = await history
      .select(COLUMNS)
      .eq("owner_id", establishment.id)
      .order("recorded_at", { ascending: false })
      .limit(52);
    if (error) throw error;
    return res.status(200).json(data);
  }

  const sales = validateSales(await readJson(req));
  const { data, error } = await history
    .insert({ owner_id: establishment.id, recorded_at: new Date().toISOString(), sales })
    .select(COLUMNS)
    .single();
  if (error) throw error;
  return res.status(201).json(data);
});
