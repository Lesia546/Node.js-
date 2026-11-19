import { getCurrentUser, requireUser } from "../../context";
import { NotFound, ValidationError } from "../../errors";
import type { Logger } from "../../logger";
import type { FeedFilter, FeedPage, Publication, PublicationRepository } from "./types";

export interface CreatePublicationInput {
  title: string;
  description: string;
  categoryId: number;
  location?: string;
  startsAt?: string;
  durationMinutes?: number;
}

export interface CreateResult {
  publication: Publication;
  /** false, якщо це повторний запит із тим самим Idempotency-Key. */
  created: boolean;
}

export interface PublicationService {
  create(input: CreatePublicationInput, idempotencyKey?: string): Promise<CreateResult>;
  list(filter: FeedFilter): Promise<FeedPage>;
  getById(id: number): Promise<Publication>;
}

export interface PublicationServiceDeps {
  repository: PublicationRepository;
  logger: Logger;
}

function isValidDate(value: string): boolean {
  return !Number.isNaN(Date.parse(value));
}

/**
 * Бізнес-логіка публікацій. Користувач береться з контексту запиту (requireUser),
 * а не передається параметром (ADR-0005). Помилки лише кидаються: їх обробляє
 * глобальний обробник (ADR-0006).
 */
export function createPublicationService({
  repository,
  logger,
}: PublicationServiceDeps): PublicationService {
  const log = logger.child({ layer: "service" });

  return {
    async create(input, idempotencyKey) {
      const user = requireUser();

      if (idempotencyKey !== undefined) {
        const existing = await repository.findByIdempotencyKey(user.userId, idempotencyKey);
        if (existing) {
          log.info("повторний запит: повертаю наявну публікацію", { publicationId: existing.id });
          return { publication: existing, created: false };
        }
      }

      const title = input.title.trim();
      const description = input.description.trim();
      if (title.length < 3) {
        throw new ValidationError("Назва має містити щонайменше 3 символи");
      }
      if (description.length === 0) {
        throw new ValidationError("Опис не може бути порожнім");
      }
      if (input.startsAt !== undefined && !isValidDate(input.startsAt)) {
        throw new ValidationError("startsAt має бути датою й часом у форматі ISO 8601");
      }
      if (!(await repository.categoryExists(input.categoryId))) {
        throw new ValidationError("Такої категорії не існує");
      }

      const publication = await repository.insert(
        {
          authorId: user.userId,
          categoryId: input.categoryId,
          title,
          description,
          location: input.location?.trim() || null,
          startsAt: input.startsAt ?? null,
          durationMinutes: input.durationMinutes ?? null,
        },
        idempotencyKey,
      );
      log.info("публікацію створено", {
        publicationId: publication.id,
        status: publication.status,
      });
      return { publication, created: true };
    },

    async list(filter) {
      if (filter.from !== undefined && !isValidDate(filter.from)) {
        throw new ValidationError("from має бути датою й часом у форматі ISO 8601");
      }
      const q = filter.q?.trim();
      return repository.findFeed({ ...filter, q: q === "" ? undefined : q });
    },

    async getById(id) {
      const publication = await repository.findById(id);
      if (!publication) {
        throw new NotFound("Публікацію не знайдено");
      }
      if (publication.status === "published") {
        return publication;
      }
      // Неопубліковане бачать лише автор і модератори. Для решти воно «не існує» (404),
      // щоб не розкривати факт існування.
      const user = getCurrentUser();
      const canSee =
        user !== undefined &&
        (user.userId === publication.authorId ||
          user.role === "moderator" ||
          user.role === "admin");
      if (!canSee) {
        throw new NotFound("Публікацію не знайдено");
      }
      return publication;
    },
  };
}
