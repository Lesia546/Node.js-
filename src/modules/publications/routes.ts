import type { FastifyInstance } from "fastify";
import { requireUser } from "../../context";
import type { PublicationService } from "./service";

interface CreateBody {
  title: string;
  description: string;
  categoryId: number;
  location?: string;
  startsAt?: string;
  durationMinutes?: number;
}

interface FeedQuery {
  categoryId?: number;
  q?: string;
  from?: string;
  page?: number;
}

interface IdParams {
  id: number;
}

const createSchema = {
  headers: {
    type: "object",
    properties: {
      "idempotency-key": {
        type: "string",
        minLength: 1,
        maxLength: 64,
        pattern: "^[A-Za-z0-9_-]+$",
      },
    },
  },
  body: {
    type: "object",
    required: ["title", "description", "categoryId"],
    additionalProperties: false,
    properties: {
      title: { type: "string", minLength: 3, maxLength: 200 },
      description: { type: "string", minLength: 1, maxLength: 5000 },
      categoryId: { type: "integer", minimum: 1 },
      location: { type: "string", maxLength: 200 },
      startsAt: { type: "string", format: "date-time" },
      durationMinutes: { type: "integer", minimum: 1 },
    },
  },
};

const feedSchema = {
  querystring: {
    type: "object",
    properties: {
      categoryId: { type: "integer", minimum: 1 },
      q: { type: "string", maxLength: 100 },
      from: { type: "string", format: "date-time" },
      page: { type: "integer", minimum: 1, default: 1 },
    },
  },
};

const idSchema = {
  params: {
    type: "object",
    required: ["id"],
    properties: { id: { type: "integer", minimum: 1 } },
  },
};

/** Автентифікація раніше за валідацію: гість без токена отримує 401, а не 400. */
const requireAuthenticated = (_request: unknown, _reply: unknown, done: () => void): void => {
  requireUser();
  done();
};

/** Роути знають лише про HTTP: приймають запит, викликають сервіс, віддають відповідь. */
export function registerPublicationRoutes(app: FastifyInstance, service: PublicationService): void {
  // S2: створити оголошення
  app.post<{ Body: CreateBody; Headers: { "idempotency-key"?: string } }>(
    "/publications",
    { schema: createSchema, preValidation: requireAuthenticated },
    async (request, reply) => {
      const { publication, created } = await service.create(
        request.body,
        request.headers["idempotency-key"],
      );
      reply.status(created ? 201 : 200);
      return publication;
    },
  );

  // S3: стрічка й пошук
  app.get<{ Querystring: FeedQuery }>("/publications", { schema: feedSchema }, (request) =>
    service.list({
      categoryId: request.query.categoryId,
      q: request.query.q,
      from: request.query.from,
      page: request.query.page ?? 1,
    }),
  );

  // S4: деталі
  app.get<{ Params: IdParams }>("/publications/:id", { schema: idSchema }, (request) =>
    service.getById(request.params.id),
  );
}
