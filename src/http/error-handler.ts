import type { FastifyInstance } from "fastify";
import { AppError, InternalError, NotFound, ValidationError } from "../errors";
import { describeError, type Logger } from "../logger";

/** Єдиний формат помилки з spec.md (розділ 4). */
export interface ErrorBody {
  error: { code: string; message: string; requestId: string };
}

export function buildErrorBody(error: AppError, requestId: string): ErrorBody {
  return { error: { code: error.code, message: error.message, requestId } };
}

interface FrameworkError {
  statusCode?: unknown;
  validation?: unknown;
  message?: unknown;
}

/** Перетворює будь-яку помилку на AppError. Деталі невідомих помилок клієнту не віддаються. */
export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }
  if (typeof error === "object" && error !== null) {
    const { statusCode, validation, message } = error as FrameworkError;
    if (typeof statusCode === "number" && statusCode >= 400 && statusCode < 500) {
      // Помилки самого Fastify (схема, некоректний JSON, завеликий запит) — це помилки клієнта.
      const text =
        validation !== undefined && typeof message === "string" ? message : "Некоректний запит";
      return new ValidationError(text, { cause: error });
    }
  }
  return new InternalError("Внутрішня помилка сервера", { cause: error });
}

/** Єдина точка обробки помилок (ADR-0006): жодних try/catch у роутах і сервісах. */
export function registerErrorHandling(app: FastifyInstance, logger: Logger): void {
  const log = logger.child({ layer: "route" });

  app.setErrorHandler((error, request, reply) => {
    const appError = toAppError(error);
    const fields = {
      requestId: request.id,
      code: appError.code,
      status: appError.httpStatus,
      ...describeError(appError.cause ?? appError),
    };
    if (appError.httpStatus >= 500) {
      log.error("запит завершився помилкою", fields);
    } else {
      log.warn("запит відхилено", fields);
    }
    reply.status(appError.httpStatus).send(buildErrorBody(appError, request.id));
  });

  app.setNotFoundHandler((request, reply) => {
    reply.status(404).send(buildErrorBody(new NotFound("Маршрут не знайдено"), request.id));
  });
}
