import type { Logger } from "../../logger";
import type { FeedFilter, FeedItem, FeedPage, Publication, PublicationRepository } from "./types";

export const FEED_PAGE_SIZE = 20;

// Статичні довідники: імітують JOIN зі стрічки SQL (категорії й організації).
const CATEGORIES = new Map([
  [1, "Допомога тваринам"],
  [2, "Екологія"],
  [3, "Допомога людям"],
]);
const ORGANIZATIONS = new Map([[1, "Добрі справи"]]);

const SEED_TIME = "2026-11-01T00:00:00.000Z";

function seedPublication(
  id: number,
  fields: Pick<Publication, "authorId" | "organizationId" | "categoryId" | "title" | "status"> &
    Pick<Publication, "startsAt">,
): Publication {
  return {
    id,
    description: "Опис оголошення",
    location: null,
    durationMinutes: null,
    createdAt: SEED_TIME,
    updatedAt: SEED_TIME,
    ...fields,
  };
}

function createSeed(): Publication[] {
  return [
    seedPublication(1, {
      authorId: 1,
      organizationId: 1,
      categoryId: 1,
      title: "Прибирання в притулку",
      status: "published",
      startsAt: "2026-12-01T10:00:00.000Z",
    }),
    seedPublication(2, {
      authorId: 1,
      organizationId: null,
      categoryId: 3,
      title: "Збір теплих речей",
      status: "pending",
      startsAt: "2026-12-05T12:00:00.000Z",
    }),
    seedPublication(3, {
      authorId: 2,
      organizationId: 1,
      categoryId: 2,
      title: "Посадка дерев у парку",
      status: "published",
      startsAt: "2026-12-10T09:00:00.000Z",
    }),
    seedPublication(4, {
      authorId: 2,
      organizationId: null,
      categoryId: 1,
      title: "Вигул собак із притулку",
      status: "published",
      startsAt: null,
    }),
  ];
}

// Як у SQL Server: NULL сортується першим, далі за id.
function startsAtOrder(a: Publication, b: Publication): number {
  const left = a.startsAt === null ? Number.NEGATIVE_INFINITY : Date.parse(a.startsAt);
  const right = b.startsAt === null ? Number.NEGATIVE_INFINITY : Date.parse(b.startsAt);
  if (left !== right) {
    return left < right ? -1 : 1;
  }
  return a.id - b.id;
}

function toFeedItem(publication: Publication): FeedItem {
  const organizationName =
    publication.organizationId === null
      ? null
      : (ORGANIZATIONS.get(publication.organizationId) ?? null);
  return {
    id: publication.id,
    title: publication.title,
    location: publication.location,
    startsAt: publication.startsAt,
    categoryName: CATEGORIES.get(publication.categoryId) ?? "",
    organizationName,
  };
}

/** Репозиторій у пам'яті (етап A прототипу). На етапі B його замінює SQL-версія. */
export function createStaticPublicationRepository(logger: Logger): PublicationRepository {
  const log = logger.child({ layer: "repository" });
  const rows = createSeed();
  const keys = new Map<string, number>();
  let nextId = Math.max(...rows.map((row) => row.id)) + 1;

  return {
    async insert(data, idempotencyKey) {
      const now = new Date().toISOString();
      const publication: Publication = {
        ...data,
        id: nextId,
        organizationId: null,
        status: "pending",
        createdAt: now,
        updatedAt: now,
      };
      nextId += 1;
      rows.push(publication);
      if (idempotencyKey !== undefined) {
        keys.set(`${data.authorId}:${idempotencyKey}`, publication.id);
      }
      log.info("INSERT Publications", { publicationId: publication.id });
      return publication;
    },

    async findById(id) {
      log.info("SELECT Publications by id", { publicationId: id });
      return rows.find((row) => row.id === id);
    },

    async findByIdempotencyKey(authorId, key) {
      const id = keys.get(`${authorId}:${key}`);
      return id === undefined ? undefined : rows.find((row) => row.id === id);
    },

    async findFeed(filter: FeedFilter): Promise<FeedPage> {
      const needle = filter.q?.toLowerCase();
      const from = filter.from === undefined ? undefined : Date.parse(filter.from);
      const matched = rows
        .filter((row) => row.status === "published")
        .filter((row) => filter.categoryId === undefined || row.categoryId === filter.categoryId)
        .filter((row) => needle === undefined || row.title.toLowerCase().includes(needle))
        .filter(
          (row) =>
            from === undefined || (row.startsAt !== null && Date.parse(row.startsAt) >= from),
        )
        .sort(startsAtOrder);
      const offset = (filter.page - 1) * FEED_PAGE_SIZE;
      log.info("SELECT feed", { total: matched.length, page: filter.page });
      return {
        items: matched.slice(offset, offset + FEED_PAGE_SIZE).map(toFeedItem),
        page: filter.page,
        pageSize: FEED_PAGE_SIZE,
        total: matched.length,
      };
    },

    async categoryExists(categoryId) {
      return CATEGORIES.has(categoryId);
    },
  };
}
