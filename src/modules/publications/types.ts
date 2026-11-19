/** Єдиний enum статусів публікації (spec.md, розділ 3). */
export const PUBLICATION_STATUSES = [
  "draft",
  "pending",
  "published",
  "rejected",
  "hidden",
  "completed",
] as const;

export type PublicationStatus = (typeof PUBLICATION_STATUSES)[number];

export interface Publication {
  id: number;
  authorId: number;
  organizationId: number | null;
  categoryId: number;
  title: string;
  description: string;
  status: PublicationStatus;
  location: string | null;
  startsAt: string | null;
  durationMinutes: number | null;
  createdAt: string;
  updatedAt: string;
}

/** Дані для створення: статус і час виставляє сервіс, а не клієнт. */
export interface NewPublication {
  authorId: number;
  categoryId: number;
  title: string;
  description: string;
  location: string | null;
  startsAt: string | null;
  durationMinutes: number | null;
}

export interface FeedFilter {
  categoryId?: number;
  q?: string;
  from?: string;
  page: number;
}

/** Рядок стрічки: назви категорії й організації вже всередині (один запит, без N+1). */
export interface FeedItem {
  id: number;
  title: string;
  location: string | null;
  startsAt: string | null;
  categoryName: string;
  organizationName: string | null;
}

export interface FeedPage {
  items: FeedItem[];
  page: number;
  pageSize: number;
  total: number;
}

/** Контракт доступу до даних: сервіс знає лише його, а не статику чи SQL (ADR-0005). */
export interface PublicationRepository {
  insert(data: NewPublication, idempotencyKey: string | undefined): Promise<Publication>;
  findById(id: number): Promise<Publication | undefined>;
  findByIdempotencyKey(authorId: number, key: string): Promise<Publication | undefined>;
  findFeed(filter: FeedFilter): Promise<FeedPage>;
  categoryExists(categoryId: number): Promise<boolean>;
}
