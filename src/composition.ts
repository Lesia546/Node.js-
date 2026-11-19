import type { FastifyInstance } from "fastify";
import { buildServer } from "./http/server";
import { createLogger, type Logger } from "./logger";
import {
  createPublicationService,
  createStaticPublicationRepository,
  registerPublicationRoutes,
} from "./modules/publications";
import { createStaticAuthenticator } from "./modules/users";

/**
 * Composition root (ADR-0005): єдине місце, де збираються ресурси й залежності.
 * Етап A: статичні репозиторії. Етап B замінить їх на SQL-версії лише тут.
 */
export function createApplication(logger: Logger = createLogger()): FastifyInstance {
  const app = buildServer({ logger, authenticate: createStaticAuthenticator() });

  const publications = createPublicationService({
    repository: createStaticPublicationRepository(logger),
    logger,
  });
  registerPublicationRoutes(app, publications);

  return app;
}
