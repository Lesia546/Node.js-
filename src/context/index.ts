import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { Forbidden, Unauthenticated } from "../errors";

export type Role = "user" | "moderator" | "admin";
/** Користувач-ініціатор: хто виконує поточний запит. */
export interface CurrentUser {
  userId: number;
  role: Role;
}

/** Контекст одного запиту або фонового процесу (ADR-0005). */
export interface RequestContext {
  /** business-process ID: однаковий у всіх логах цього запиту, на будь-якому шарі. */
  requestId: string;
  /** Користувач-ініціатор; null для гостя й фонових процесів. */
  userId: number | null;
  role: Role | null;
}

const storage = new AsyncLocalStorage<RequestContext>();

// Безпечні символи й обмежена довжина: захист від підробки рядків логу через заголовок.
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export function newRequestId(): string {
  return randomUUID();
}

/** Бере id із заголовка клієнта лише якщо він безпечний, інакше генерує новий. */
export function resolveRequestId(candidate: unknown): string {
  return typeof candidate === "string" && REQUEST_ID_PATTERN.test(candidate)
    ? candidate
    : newRequestId();
}

export function createContext(requestId: string = newRequestId()): RequestContext {
  return { requestId, userId: null, role: null };
}

/** Виконує fn так, що getContext() усередині (і в усіх її await) повертає context. */
export function runWithContext<T>(context: RequestContext, fn: () => T): T {
  return storage.run(context, fn);
}

export function getContext(): RequestContext | undefined {
  return storage.getStore();
}

/** Викликається після автентифікації: записує користувача в контекст поточного запиту. */
export function setCurrentUser(userId: number, role: Role): void {
  const context = storage.getStore();
  if (context) {
    context.userId = userId;
    context.role = role;
  }
}

export function getCurrentUser(): CurrentUser | undefined {
  const context = storage.getStore();
  if (context === undefined || context.userId === null || context.role === null) {
    return undefined;
  }
  return { userId: context.userId, role: context.role };
}
/** Користувач обов'язковий: для гостя кидає Unauthenticated (401). */
export function requireUser(): CurrentUser {
  const user = getCurrentUser();
  if (!user) {
    throw new Unauthenticated();
  }
  return user;
}

/** Потрібна одна з ролей: інакше Forbidden (403). */
export function requireRole(...roles: Role[]): CurrentUser {
  const user = requireUser();
  if (!roles.includes(user.role)) {
    throw new Forbidden();
  }
  return user;
}
