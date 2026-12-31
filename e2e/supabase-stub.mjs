// Just enough of Supabase's REST API for the smoke test.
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
const inserts = [];

createServer((request, response) => {
  const url = new URL(request.url, "http://stub");
  const send = (status, body) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };

  if (url.pathname === "/__inserts") return send(200, inserts);

  const table = url.pathname.replace("/rest/v1/", "");

  if (request.method === "POST") {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      inserts.push({ table, row: JSON.parse(body) });
      send(201, []);
    });
    return;
  }

  const day = url.searchParams.get("day_of_week")?.replace("eq.", "");
  const rows = (tables[table] ?? []).filter(
    (row) => day === undefined || String(row.day_of_week) === day
  );

  // `.single()` asks for one object rather than an array.
  if (request.headers.accept?.includes("vnd.pgrst.object")) {
    return rows[0]
      ? send(200, rows[0])
      : send(406, { code: "PGRST116", message: "no rows" });
  }

  send(200, rows);
}).listen(STUB_PORT, "127.0.0.1");
