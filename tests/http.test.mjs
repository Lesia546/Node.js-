import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { buildServer } from "../dist/http/server.js";
import { createLogger } from "../dist/logger/index.js";
import { Conflict } from "../dist/errors/index.js";

function createTestApp(t) {
  const records = [];
  const logger = createLogger((record) => records.push(record));
  const app = buildServer({ logger });
  t.after(() => app.close());
  return { app, logger, records };
}

test("GET /health відповідає 200", async (t) => {
  const { app } = createTestApp(t);
  const response = await app.inject({ method: "GET", url: "/health" });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { status: "ok" });
});

test("AC-10: невідомий маршрут → 404 у єдиному форматі", async (t) => {
  const { app } = createTestApp(t);
  const response = await app.inject({ method: "GET", url: "/nope" });

  assert.equal(response.statusCode, 404);
  const { error } = response.json();
  assert.equal(error.code, "NOT_FOUND");
  assert.equal(typeof error.message, "string");
  assert.equal(error.requestId, response.headers["x-request-id"]);
});

test("AC-10: Conflict із сервісу → 409 у єдиному форматі", async (t) => {
  const { app } = createTestApp(t);
  app.get("/__test/conflict", () => {
    throw new Conflict("Заявка вже існує");
  });

  const response = await app.inject({ method: "GET", url: "/__test/conflict" });

  assert.equal(response.statusCode, 409);
  assert.deepEqual(response.json().error.code, "CONFLICT");
  assert.equal(response.json().error.message, "Заявка вже існує");
});

test("AC-10: невідома помилка → 500 без стека й внутрішніх деталей", async (t) => {
  const { app, records } = createTestApp(t);
  app.get("/__test/boom", () => {
    throw new Error("секретна деталь SQL");
  });

  const response = await app.inject({ method: "GET", url: "/__test/boom" });

  assert.equal(response.statusCode, 500);
  assert.equal(response.json().error.code, "INTERNAL");
  assert.ok(!response.body.includes("секретна"));
  assert.doesNotMatch(response.body, /\.js:\d+/);

  const logged = records.find((record) => record.level === "error" && record.code === "INTERNAL");
  assert.ok(logged, "помилка має бути в логах");
  assert.equal(logged.errMessage, "секретна деталь SQL");
  assert.equal(typeof logged.errStack, "string");
  assert.equal(logged.requestId, response.headers["x-request-id"]);
});

test("AC-10: невалідне тіло й зламаний JSON → 400 VALIDATION_ERROR", async (t) => {
  const { app } = createTestApp(t);
  app.post(
    "/__test/validate",
    {
      schema: {
        body: {
          type: "object",
          required: ["title"],
          properties: { title: { type: "string", minLength: 3 } },
        },
      },
    },
    () => ({ ok: true }),
  );

  for (const payload of [{}, { title: "ab" }]) {
    const response = await app.inject({ method: "POST", url: "/__test/validate", payload });
    assert.equal(response.statusCode, 400);
    assert.equal(response.json().error.code, "VALIDATION_ERROR");
  }

  const broken = await app.inject({
    method: "POST",
    url: "/__test/validate",
    headers: { "content-type": "application/json" },
    payload: '{"title":',
  });
  assert.equal(broken.statusCode, 400);
  assert.equal(broken.json().error.code, "VALIDATION_ERROR");

  const valid = await app.inject({
    method: "POST",
    url: "/__test/validate",
    payload: { title: "abc" },
  });
  assert.equal(valid.statusCode, 200);
});

test("X-Request-Id: безпечний заголовок зберігається, небезпечний замінюється", async (t) => {
  const { app } = createTestApp(t);

  const kept = await app.inject({
    method: "GET",
    url: "/health",
    headers: { "x-request-id": "client-req-0001" },
  });
  assert.equal(kept.headers["x-request-id"], "client-req-0001");

  const replaced = await app.inject({
    method: "GET",
    url: "/health",
    headers: { "x-request-id": "bad id" },
  });
  assert.notEqual(replaced.headers["x-request-id"], "bad id");
  assert.match(replaced.headers["x-request-id"], /^[A-Za-z0-9_-]{8,64}$/);
});

test("AC-11: requestId однаковий у логах routes, services і repositories", async (t) => {
  const { app, logger, records } = createTestApp(t);
  app.get("/__test/layers", async () => {
    logger.child({ layer: "route" }).info("обробник");
    await sleep(5);
    logger.child({ layer: "service" }).info("бізнес-логіка");
    await sleep(5);
    logger.child({ layer: "repository" }).info("доступ до даних");
    return { ok: true };
  });

  const [first, second] = await Promise.all([
    app.inject({ method: "GET", url: "/__test/layers" }),
    app.inject({ method: "GET", url: "/__test/layers" }),
  ]);
  const ids = [first, second].map((response) => response.headers["x-request-id"]);

  assert.notEqual(ids[0], ids[1]);
  for (const id of ids) {
    const layers = new Set(
      records.filter((record) => record.requestId === id).map((record) => record.layer),
    );
    assert.deepEqual([...layers].sort(), ["repository", "route", "service"]);
  }
});

test("AC-11: контекст не губиться після читання тіла POST", async (t) => {
  const { app, logger, records } = createTestApp(t);
  app.post("/__test/body-layers", async () => {
    await sleep(1);
    logger.child({ layer: "service" }).info("після тіла");
    return { ok: true };
  });

  const response = await app.inject({
    method: "POST",
    url: "/__test/body-layers",
    payload: { title: "abc" },
  });

  const record = records.find((entry) => entry.msg === "після тіла");
  assert.ok(record, "логер сервісу має записати подію");
  assert.equal(record.requestId, response.headers["x-request-id"]);
});

test("кожен запит логується після завершення з requestId і статусом", async (t) => {
  const { app, records } = createTestApp(t);
  const response = await app.inject({ method: "GET", url: "/health" });
  await sleep(20);

  const entry = records.find((record) => record.msg === "запит завершено");
  assert.ok(entry);
  assert.equal(entry.requestId, response.headers["x-request-id"]);
  assert.equal(entry.status, 200);
  assert.equal(entry.method, "GET");
});
