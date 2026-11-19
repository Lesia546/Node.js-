import type { CurrentUser, Role } from "../../context";

interface StaticUser {
  id: number;
  name: string;
  role: Role;
  token: string;
}

// Тестові дані прототипу: справжні паролі, хеші й токени з'являються разом із БД (сценарій S1).
const STATIC_USERS: readonly StaticUser[] = [
  { id: 1, name: "Іван", role: "user", token: "token-ivan" },
  { id: 2, name: "Оля", role: "user", token: "token-olya" },
  { id: 3, name: "Модератор", role: "moderator", token: "token-mod" },
  { id: 4, name: "Адмін", role: "admin", token: "token-admin" },
];

export function createStaticAuthenticator(
  users: readonly StaticUser[] = STATIC_USERS,
): (token: string) => CurrentUser | undefined {
  const byToken = new Map(users.map((user) => [user.token, { userId: user.id, role: user.role }]));
  return (token) => byToken.get(token);
}
