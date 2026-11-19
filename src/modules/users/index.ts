/**
 * Модуль users — публічний інтерфейс.
 * Відповідальність: реєстрація, вхід, профіль, інтереси, ролі.
 * Дозволені залежності: лише db (spec.md, розділ 2).
 * Інші модулі імпортують лише цей файл.
 */
export const MODULE_NAME = "users";

export { createStaticAuthenticator } from "./static-users";
