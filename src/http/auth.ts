import type { FastifyInstance } from "fastify";
import { setCurrentUser, type CurrentUser } from "../context";
import { Unauthenticated } from "../errors";

/** Перетворює токен на користувача. Реалізацію підставляє composition root. */
export type Authenticator = (token: string) => CurrentUser | undefined;

const BEARER_PATTERN = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/;

/**
 * Без заголовка Authorization запит вважається гостьовим. Якщо заголовок є, але токен
 * недійсний, запит відхиляється (401). Реєструвати після хука, що створює контекст.
 */
export function registerAuth(app: FastifyInstance, authenticate: Authenticator): void {
  app.addHook("onRequest", (request, _reply, done) => {
    const header = request.headers.authorization;
    if (header === undefined) {
      done();
      return;
    }
    const token = BEARER_PATTERN.exec(header)?.[1];
    const user = token === undefined ? undefined : authenticate(token);
    if (!user) {
      throw new Unauthenticated("Недійсний токен");
    }
    setCurrentUser(user.userId, user.role);
    done();
  });
}
