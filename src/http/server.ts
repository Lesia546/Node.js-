import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type HookHandlerDoneFunction,
} from "fastify";
import { createContext, resolveRequestId, runWithContext, type RequestContext } from "../context";
import type { Logger } from "../logger";
import { registerAuth, type Authenticator } from "./auth";
import { registerErrorHandling } from "./error-handler";

export interface ServerDeps {
  logger: Logger;
  /** Перевірка токена; без неї будь-який токен недійсний. */
  authenticate?: Authenticator;
}

// Контекст, створений в onRequest; preValidation і preHandler відновлюють його для обробника.
const contexts = new WeakMap<FastifyRequest, RequestContext>();

export function buildServer({ logger, authenticate }: ServerDeps): FastifyInstance {
  const app = Fastify({
    logger: false,
    // business-process ID: безпечний X-Request-Id від клієнта або новий UUID.
    genReqId: (req) => resolveRequestId(req.headers["x-request-id"]),
  });
  const accessLog = logger.child({ layer: "route" });

  app.addHook("onRequest", (request, reply, done) => {
    const context = createContext(request.id);
    contexts.set(request, context);
    reply.header("x-request-id", request.id);
    runWithContext(context, done);
  });

  registerAuth(app, authenticate ?? (() => undefined));

  // Тіло запиту читається подіями потоку, де контекст міг загубитися: відновлюємо його
  // перед валідацією й перед обробником.
  const restoreContext = (
    request: FastifyRequest,
    _reply: FastifyReply,
    done: HookHandlerDoneFunction,
  ): void => {
    const context = contexts.get(request);
    if (context) {
      runWithContext(context, done);
    } else {
      done();
    }
  };
  app.addHook("preValidation", restoreContext);
  app.addHook("preHandler", restoreContext);

  app.addHook("onResponse", (request, reply, done) => {
    accessLog.info("запит завершено", {
      requestId: request.id,
      method: request.method,
      url: request.url,
      status: reply.statusCode,
      durationMs: Math.round(reply.elapsedTime),
    });
    done();
  });

  registerErrorHandling(app, logger);

  app.get("/health", () => ({ status: "ok" }));

  return app;
}
