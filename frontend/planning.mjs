import { translate as t } from "./locale.mjs";
import { dateForDay } from "../shared/scheduling.mjs";

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

export function shiftTable(shifts, week, showEmployee) {
  const table = element("table", "");
  const header = table.createTHead().insertRow();
  for (const label of [
    ...(showEmployee ? [t("Colaborador")] : []),
    t("Data"),
    t("Turno"),
    t("Entrada"),
    t("Saída"),
  ]) {
    const cell = element("th", label);
    cell.scope = "col";
    header.append(cell);
  }

  const body = table.createTBody();
  for (const shift of shifts) {
    const row = body.insertRow();
    const day = dateForDay(week, shift.day_index);
    for (const value of [
      ...(showEmployee ? [shift.employee_name] : []),
      day,
      shift.slot === "day" ? t("Dia") : t("Noite"),
      shift.starts_at.slice(0, 5),
      shift.ends_at.slice(0, 5),
    ]) {
      row.insertCell().textContent = value;
    }
  }
  return table;
}

export function showPublishedSchedules(result, root, week, role, { acknowledge, showVersion } = {}) {
  const { publication, shifts, history, unread } = result;
  root.replaceChildren();
  if (!publication) {
    root.append(element("p", t("Ainda não foi publicada uma escala para esta semana.")));
    return;
  }
  const timestamp = new Date(publication.published_at).toLocaleString(document.documentElement.lang);
  root.append(
    element(
      "p",
      `${document.documentElement.lang === "en" ? "Version" : "Versão"} ${publication.revision} · ${timestamp}`,
    ),
  );
  if (unread) {
    const notice = element("button", t("Nova escala · Marcar como lida"));
    notice.type = "button";
    notice.className = "secondary-action";
    notice.addEventListener("click", () => acknowledge(publication.id));
    root.append(notice);
  }
  if (shifts.length) root.append(shiftTable(shifts, week, role === "manager"));
  else root.append(element("p", t("Sem turnos nesta escala.")));

  if (history.length > 1) {
    const group = element("label", t("Versões publicadas"));
    const select = element("select", "");
    select.setAttribute("aria-label", t("Versões publicadas"));
    for (const version of history) {
      select.add(new Option(String(version.revision), version.id, false, publication.id === version.id));
    }
    select.addEventListener("change", () => showVersion(select.value));
    group.append(select);
    root.append(group);
  }
}

export function renderCalendar(exceptions, employees, root, remove) {
  const employeesById = new Map(employees.map((employee) => [employee.id, employee.name]));
  const names = { vacation: t("Férias"), absence: t("Falta"), holiday: t("Feriado") };
  root.replaceChildren();
  for (const exception of exceptions) {
    const item = element(
      "li",
      `${names[exception.kind]} · ${exception.label} · ${exception.starts_on} a ${exception.ends_on}`,
    );
    const employee = employeesById.get(exception.employee_id);
    if (employee) item.append(` · ${employee}`);
    const button = element("button", t("Remover"));
    button.type = "button";
    button.className = "secondary-action";
    button.addEventListener("click", () => remove(exception.id, exception.label));
    item.append(" ", button);
    root.append(item);
  }
  if (!exceptions.length) root.append(element("li", t("Sem exceções no calendário.")));
}
