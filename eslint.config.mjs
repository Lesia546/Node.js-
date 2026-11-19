import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores(["dist/**", "node_modules/**", "coverage/**", ".dependency-cruiser.cjs"]),
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    rules: {
      eqeqeq: ["error", "always"],
      // ADR-0003: клієнт SQL Server імпортується лише в src/db
      "no-restricted-imports": [
        "error",
        { paths: [{ name: "mssql", message: "Імпортуйте mssql лише в src/db (ADR-0003)." }] },
      ],
    },
  },
  {
    files: ["src/db/**/*.ts"],
    rules: { "no-restricted-imports": "off" },
  },
  {
    files: ["src/**/*.ts"],
    // ADR-0005: без протягування десятків параметрів
    rules: { "max-params": ["error", 4] },
  },
  {
    files: ["src/modules/**/service.ts", "src/modules/**/repository*.ts"],
    // Сервіси й репозиторії не знають про HTTP, а SQL-клієнт доступний лише в src/db
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "mssql", message: "Імпортуйте mssql лише в src/db (ADR-0003)." },
            {
              name: "fastify",
              message:
                "Сервіси й репозиторії не знають про HTTP: Fastify лише в routes.ts і src/http.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/modules/**/routes.ts", "src/modules/**/service.ts"],
    // ADR-0006: помилки обробляє єдиний глобальний обробник
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "TryStatement",
          message:
            "Не використовуйте try/catch у роутах і сервісах: помилки обробляє глобальний обробник (ADR-0006).",
        },
      ],
    },
  },
);
