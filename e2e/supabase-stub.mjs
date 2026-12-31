// Just enough of Supabase's REST API for the smoke test.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { STUB_PORT } from "./env.mjs";

const tables = {
  services: [
    {
      id: "11111111-1111-4111-8111-111111111111",
      slug: "smoke-wax",
      name: "Smoke Test Wax",
      category: "Face",
      price: 1000,
      duration_minutes: 30,
      is_active: true,
    },
  ],
  business_hours: [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    id: String(day),
    day_of_week: day,
    opening_time: "09:00",
    closing_time: "18:00",
    is_open: true,
  })),
};

const operators = {
  eq: (value, wanted) => value === wanted,
  lt: (value, wanted) => value < wanted,
  gt: (value, wanted) => value > wanted,
  lte: (value, wanted) => value <= wanted,
  in: (value, wanted) =>
    wanted.slice(1, -1).replaceAll('"', "").split(",").includes(value),
};

function matches(row, params) {
  return [...params].every(([column, filter]) => {
    const dot = filter.indexOf(".");
    const test = operators[filter.slice(0, dot)];
    // Parameters that are not filters (select, order, limit) match everything.
    return !test || test(String(row[column]), filter.slice(dot + 1));
  });
}

createServer(async (request, response) => {
  const url = new URL(request.url, "http://stub");
  const send = (status, body) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };

  if (url.pathname.startsWith("/__tables/")) {
    return send(200, tables[url.pathname.slice("/__tables/".length)] ?? []);
  }

  const table = url.pathname.replace("/rest/v1/", "");
  const rows = (tables[table] ?? []).filter((row) =>
    matches(row, url.searchParams)
  );
  let body = "";
  for await (const chunk of request) body += chunk;

  if (request.method === "POST") {
    (tables[table] ??= []).push({
      id: randomUUID(),
      attempts: 0,
      next_attempt_at: new Date().toISOString(),
      ...JSON.parse(body),
    });
    return send(201, []);
  }

  if (request.method === "PATCH") {
    rows.forEach((row) => Object.assign(row, JSON.parse(body)));
    return send(200, rows);
  }

  if (request.method === "DELETE") {
    tables[table] = (tables[table] ?? []).filter((row) => !rows.includes(row));
    return send(200, rows);
  }

  // `.single()` asks for one object rather than an array.
  if (request.headers.accept?.includes("vnd.pgrst.object")) {
    return rows[0]
      ? send(200, rows[0])
      : send(406, { code: "PGRST116", message: "no rows" });
  }

  send(200, rows);
}).listen(STUB_PORT, "127.0.0.1");
