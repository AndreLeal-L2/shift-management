const north = "21000000-0000-4000-8000-000000000001";
const south = "21000000-0000-4000-8000-000000000002";
const staff = "21000000-0000-4000-8000-000000000003";
const SHARED_DAYS = ["seg", "ter", "qua", "qui", "sex", "sab", "dom"];
const sampleTeam = ["Alice Demo", "Bruno Demo", "Catarina Demo", "Daniel Demo", "Eva Demo", "Francisco Demo"];
const establishments = [
  { id: north, name: "Relleno Demo · Norte", role: "manager" },
  { id: south, name: "Relleno Demo · Sul", role: "manager" },
  { id: staff, name: "Área individual · Demo", role: "employee" },
];
let signedIn = true;
const employees = new Map(
  establishments.map(({ id }, index) => [
    id,
    sampleTeam.map((name, person) => ({
      id: `30000000-0000-4000-8000-${String(10 * index + person + 1).padStart(12, "0")}`,
      name,
      role: ["Cozinha", "Sala", "Caixa"][person % 3],
      max_hours: person % 2 === 0 ? 32 : 40,
      availability: Object.fromEntries(
        SHARED_DAYS.map((day, position) => [day, (position + person) % 6 === 0 ? [] : ["day", "night"]]),
      ),
    })),
  ]),
);
const sales = new Map(
  establishments.map(({ id }) => [
    id,
    [
      {
        id: "31000000-0000-4000-8000-000000000001",
        sales: { seg: 900, ter: 1000, qua: 1200, qui: 1500, sex: 2300, sab: 2700, dom: 1650 },
        recorded_at: "2026-01-01T10:00:00Z",
      },
    ],
  ]),
);
const calendar = new Map(establishments.map(({ id }) => [id, []]));
const publications = new Map();
const receipts = new Set();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

function demoSession() {
  return signedIn
    ? { authenticated: true, user: { id: staff, email: "team@example.invalid" }, establishments }
    : { authenticated: false };
}

export async function demoFetch(endpoint, options, establishmentId) {
  const { pathname, searchParams } = new URL(endpoint, "https://demo.invalid");
  const method = options.method || "GET";
  const body = options.body ? JSON.parse(options.body) : {};
  if (pathname === "/auth") {
    if (method === "DELETE") {
      signedIn = false;
      return new Response(null, { status: 204 });
    }
    if (method === "POST") signedIn = true;
    return json(demoSession());
  }
  if (!signedIn) return json({ error: "Authentication required" }, 401);
  const id = establishmentId || north;
  if (pathname === "/employees") {
    const team = employees.get(id);
    if (method === "GET") return json(team);
    if (method === "DELETE") {
      employees.set(
        id,
        team.filter((employee) => employee.id !== searchParams.get("id")),
      );
      return new Response(null, { status: 204 });
    }
    const record = { ...body, max_hours: body.maxHours, id: body.id || crypto.randomUUID() };
    employees.set(id, [...team.filter((employee) => employee.id !== record.id), record]);
    return json(record, method === "POST" ? 201 : 200);
  }
  if (pathname === "/sales") {
    const history = sales.get(id);
    if (method === "GET") return json(history);
    const record = { ...body, id: crypto.randomUUID(), recorded_at: new Date().toISOString() };
    history.unshift(record);
    return json(record, 201);
  }
  if (pathname === "/calendar") {
    const entries = calendar.get(id);
    if (method === "GET") return json(entries);
    if (method === "DELETE") {
      calendar.set(
        id,
        entries.filter((entry) => entry.id !== searchParams.get("id")),
      );
      return new Response(null, { status: 204 });
    }
    const entry = {
      id: crypto.randomUUID(),
      label: body.label,
      kind: body.kind,
      starts_on: body.startsOn,
      ends_on: body.endsOn,
      employee_id: body.employeeId || null,
    };
    entries.push(entry);
    return json(entry, 201);
  }
  if (pathname === "/schedules") {
    const week = searchParams.get("week") || body.weekStart;
    const key = `${id === staff ? north : id}:${week}`;
    const versions = publications.get(key) || [];
    if (method === "PUT") {
      receipts.add(body.publicationId);
      return new Response(null, { status: 204 });
    }
    if (method === "POST") {
      const pub = {
        id: crypto.randomUUID(),
        revision: versions.length + 1,
        published_at: new Date().toISOString(),
      };
      const team = employees.get(id);
      versions.unshift({
        ...pub,
        shifts: body.shifts.map(({ employeeId, day, shift, start, end }) => ({
          employee_id: employeeId,
          employee_name: team.find((person) => person.id === employeeId)?.name,
          day_index: day,
          slot: shift,
          starts_at: start,
          ends_at: end,
        })),
      });
      publications.set(key, versions);
      return json({ id: pub.id }, 201);
    }
    const version = versions.find((item) => item.id === searchParams.get("id")) || versions[0] || null;
    const sampleEmployee = employees.get(north)[0]?.id;
    const shifts = version?.shifts.filter((row) => id !== staff || row.employee_id === sampleEmployee) || [];
    return json({
      publication: version,
      shifts,
      history: id === staff ? [] : versions,
      unread: Boolean(version && id === staff && !receipts.has(version.id)),
    });
  }
  return json({ error: "This operation is unavailable in the public demo." }, 404);
}
