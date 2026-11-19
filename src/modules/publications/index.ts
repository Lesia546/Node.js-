/**
 * Модуль publications — публічний інтерфейс.
 * Відповідальність: оголошення та їхній життєвий цикл.
 * Дозволені залежності: лише db (spec.md, розділ 2).
 * Інші модулі й composition імпортують лише цей файл.
 */
export const MODULE_NAME = "publications";

export { PUBLICATION_STATUSES } from "./types";
export type { Publication, PublicationRepository, PublicationStatus } from "./types";
export { createPublicationService } from "./service";
export type { PublicationService } from "./service";
export { registerPublicationRoutes } from "./routes";
export { createStaticPublicationRepository } from "./repository.static";
