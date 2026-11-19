import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { createApplication } from "../dist/composition.js";
import { createLogger } from "../dist/logger/index.js";

// Тестові користувачі прототипу: token-ivan (1), token-olya (2), token-mod (3), token-admin (4).
const as = (name) => ({ authorization: `Bearer token-${name}` });
const validBody = { title: "Нова акція", description: "Потрібні волонтери", categoryId: 1 };

function createTestApp(t) {
  const records = [];
  const app = createApplication(createLogger((record) => records.push(record)));
  t.after(() => app.close());
  return { app, records };
}

async function createPublication(app, user, body = validBody, extraHeaders = {}) {
  return app.inject({
    method: "POST",
    url: "/publications",
    headers: { ...as(user), ...extraHeaders },
    payload: body,
  });
}

async function feedIds(app, query = {}) {
  const response = await app.inject({ method: "GET", url: "/publications", query });
  assert.equal(response.statusCode, 200);
  return response.json().items.map((item) => item.id);
}

test("AC-2: гість не може створити публікацію (401)", async (t) => {
  const { app } = createTestApp(t);
  const response = await app.inject({ method: "POST", url: "/publications", payload: validBody });
  assert.equal(response.statusCode, 401);
  assert.equal(response.json().error.code, "UNAUTHENTICATED");

  const emptyBody = await app.inject({ method: "POST", url: "/publications", payload: {} });
  assert.equal(emptyBody.statusCode, 401, "автентифікація раніше за валідацію");
});

test("AC-2: недійсний токен або чужа схема авторизації → 401", async (t) => {
  const { app } = createTestApp(t);
  for (const authorization of ["Bearer token-nobody", "Basic abc123", "Bearer"]) {
    const response = await app.inject({
      method: "GET",
      url: "/publications",
      headers: { authorization },
    });
    assert.equal(response.statusCode, 401, authorization);
    assert.equal(response.json().error.code, "UNAUTHENTICATED");
  }
});

test("S2, AC-3: нова публікація має статус pending і не видна в стрічці", async (t) => {
  const { app } = createTestApp(t);
  const response = await createPublication(app, "olya");

  assert.equal(response.statusCode, 201);
  const publication = response.json();
  assert.equal(publication.status, "pending");
  assert.equal(publication.authorId, 2);
  assert.equal(publication.title, "Нова акція");
  assert.deepEqual(await feedIds(app), [4, 1, 3]);
});

test("S2: клієнт не може сам задати статус чи автора", async (t) => {
  const { app } = createTestApp(t);
  const response = await createPublication(app, "olya", {
    ...validBody,
    status: "published",
    authorId: 4,
  });

  assert.equal(response.statusCode, 201);
  assert.equal(response.json().status, "pending");
  assert.equal(response.json().authorId, 2);
});

test("S2: некоректні дані → 400 VALIDATION_ERROR", async (t) => {
  const { app } = createTestApp(t);
  const bodies = [
    {},
    { ...validBody, title: "ab" },
    { ...validBody, description: "" },
    { ...validBody, categoryId: 0 },
    { ...validBody, categoryId: 999 },
    { ...validBody, startsAt: "не дата" },
    { ...validBody, durationMinutes: -5 },
  ];
  for (const body of bodies) {
    const response = await createPublication(app, "ivan", body);
    assert.equal(response.statusCode, 400, JSON.stringify(body));
    assert.equal(response.json().error.code, "VALIDATION_ERROR");
  }
});

test("AC-12: той самий Idempotency-Key не створює другу публікацію", async (t) => {
  const { app } = createTestApp(t);
  const headers = { "idempotency-key": "create-akciya-1" };

  const first = await createPublication(app, "olya", validBody, headers);
  const repeat = await createPublication(app, "olya", validBody, headers);
  const other = await createPublication(app, "ivan", validBody, headers);

  assert.equal(first.statusCode, 201);
  assert.equal(repeat.statusCode, 200);
  assert.equal(repeat.json().id, first.json().id);
  assert.equal(other.statusCode, 201, "ключ діє в межах одного автора");
  assert.notEqual(other.json().id, first.json().id);

  const invalid = await createPublication(app, "olya", validBody, {
    "idempotency-key": "has space",
  });
  assert.equal(invalid.statusCode, 400);
});

test("S3: стрічка показує лише опубліковане з назвами категорії й організації", async (t) => {
  const { app } = createTestApp(t);
  const response = await app.inject({ method: "GET", url: "/publications" });

  assert.equal(response.statusCode, 200);
  const page = response.json();
  assert.deepEqual(
    page.items.map((item) => item.id),
    [4, 1, 3],
  );
  assert.equal(page.total, 3);
  assert.equal(page.page, 1);
  const item = page.items.find((entry) => entry.id === 1);
  assert.equal(item.categoryName, "Допомога тваринам");
  assert.equal(item.organizationName, "Добрі справи");
  assert.equal(page.items.find((entry) => entry.id === 4).organizationName, null);
});

test("AC-4: пошук і фільтри працюють разом", async (t) => {
  const { app } = createTestApp(t);

  assert.deepEqual(await feedIds(app, { q: "ПРИТУЛК", categoryId: 1 }), [4, 1]);
  assert.deepEqual(await feedIds(app, { q: "притулк", categoryId: 2 }), []);
  assert.deepEqual(await feedIds(app, { q: "притулк", from: "2026-12-02T00:00:00Z" }), []);
  assert.deepEqual(await feedIds(app, { from: "2026-12-05T00:00:00Z" }), [3]);
  assert.deepEqual(await feedIds(app, { categoryId: 2 }), [3]);
});

test("S3: друга сторінка порожня, а total лишається", async (t) => {
  const { app } = createTestApp(t);
  const response = await app.inject({ method: "GET", url: "/publications", query: { page: 2 } });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json().items, []);
  assert.equal(response.json().total, 3);
  assert.equal(response.json().page, 2);
});

test("S3: некоректні параметри стрічки → 400", async (t) => {
  const { app } = createTestApp(t);
  for (const query of [{ page: 0 }, { categoryId: "abc" }, { from: "вчора" }]) {
    const response = await app.inject({ method: "GET", url: "/publications", query });
    assert.equal(response.statusCode, 400, JSON.stringify(query));
    assert.equal(response.json().error.code, "VALIDATION_ERROR");
  }
});

test("S4, AC-3: неопубліковане бачать лише автор і модератори", async (t) => {
  const { app } = createTestApp(t);
  const created = await createPublication(app, "olya");
  const id = created.json().id;

  const status = async (url, user) =>
    (await app.inject({ method: "GET", url, headers: user ? as(user) : {} })).statusCode;

  assert.equal(await status(`/publications/${id}`, "olya"), 200);
  assert.equal(await status(`/publications/${id}`, "mod"), 200);
  assert.equal(await status(`/publications/${id}`, "admin"), 200);
  assert.equal(await status(`/publications/${id}`, "ivan"), 404);
  assert.equal(await status(`/publications/${id}`, null), 404);

  // заздалегідь заготовлена pending-публікація Івана
  assert.equal(await status("/publications/2", "ivan"), 200);
  assert.equal(await status("/publications/2", "olya"), 404);
});

test("S4: опубліковане бачать усі; неіснуючий і некоректний id", async (t) => {
  const { app } = createTestApp(t);

  const published = await app.inject({ method: "GET", url: "/publications/1" });
  assert.equal(published.statusCode, 200);
  assert.equal(published.json().status, "published");

  const missing = await app.inject({ method: "GET", url: "/publications/999" });
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.json().error.code, "NOT_FOUND");

  const invalid = await app.inject({ method: "GET", url: "/publications/abc" });
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.json().error.code, "VALIDATION_ERROR");
});

test("AC-11: requestId і userId однакові в логах route, service і repository", async (t) => {
  const { app, records } = createTestApp(t);
  const response = await createPublication(app, "ivan");
  await sleep(20);

  const id = response.headers["x-request-id"];
  const own = records.filter((record) => record.requestId === id);
  const layers = new Set(own.map((record) => record.layer));
  assert.deepEqual([...layers].sort(), ["repository", "route", "service"]);

  for (const layer of ["service", "repository"]) {
    const entry = own.find((record) => record.layer === layer);
    assert.equal(entry.userId, 1, `userId у шарі ${layer}`);
  }
});
