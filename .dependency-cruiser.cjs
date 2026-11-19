const allowed = {
  users: [],
  organizations: [],
  publications: [],
  discovery: ["publications"],
  applications: ["publications", "notifications"],
  moderation: ["publications", "notifications"],
  safety: ["moderation", "notifications"],
  notifications: [],
  aggregation: ["publications"],
};

const moduleRules = Object.entries(allowed).map(([name, deps]) => ({
  name: `${name}-allowed-deps`,
  severity: "error",
  comment: `Модуль ${name} може залежати лише від: ${deps.length ? deps.join(", ") : "жодного модуля"} (spec, розділ 2).`,
  from: { path: `^src/modules/${name}/` },
  to: {
    path: "^src/modules/",
    pathNot: [`^src/modules/(${[name, ...deps].join("|")})/`],
  },
}));

module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "Циклічні залежності заборонені.",
      from: {},
      to: { circular: true },
    },
    {
      name: "only-via-module-index",
      severity: "error",
      comment: "Інший модуль можна імпортувати лише через його index.ts.",
      from: { path: "^src/modules/([^/]+)/" },
      to: {
        path: "^src/modules/([^/]+)/",
        pathNot: ["^src/modules/$1/", "^src/modules/[^/]+/index\\.ts$"],
      },
    },
    {
      name: "db-only-via-index",
      severity: "error",
      comment: "До шару db звертаються лише через src/db/index.ts (ADR-0003).",
      from: { path: "^src/", pathNot: "^src/db/" },
      to: { path: "^src/db/", pathNot: "^src/db/index\\.ts$" },
    },
    {
      name: "db-no-module-deps",
      severity: "error",
      comment: "Шар db не залежить від бізнес-модулів.",
      from: { path: "^src/db/" },
      to: { path: "^src/modules/" },
    },
    {
      name: "infra-no-module-deps",
      severity: "error",
      comment:
        "Спільна інфраструктура (context, logger, errors, http) не залежить від бізнес-модулів.",
      from: { path: "^src/(context|logger|errors|http)/" },
      to: { path: "^src/modules/" },
    },
    {
      name: "outside-via-module-index",
      severity: "error",
      comment: "Код поза модулями (composition, http) імпортує модулі лише через index.ts.",
      from: { path: "^src/", pathNot: "^src/modules/" },
      to: { path: "^src/modules/[^/]+/", pathNot: "^src/modules/[^/]+/index\\.ts$" },
    },
    {
      name: "repository-only-via-index",
      severity: "error",
      comment:
        "Конкретні репозиторії підключає лише index.ts модуля (для composition): сервіси й роути знають лише інтерфейс (ADR-0005).",
      from: {
        path: "^src/modules/[^/]+/",
        pathNot: "^src/modules/[^/]+/(index|repository[^/]*)\\.ts$",
      },
      to: { path: "^src/modules/[^/]+/repository[^/]*\\.ts$" },
    },
    {
      name: "sql-only-in-repositories",
      severity: "error",
      comment: "SQL і транзакції лише в репозиторіях: роути й сервіси не звертаються до src/db.",
      from: { path: "^src/modules/[^/]+/(routes|service)\\.ts$" },
      to: { path: "^src/db/" },
    },
    ...moduleRules,
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsConfig: { fileName: "tsconfig.json" },
    tsPreCompilationDeps: true,
  },
};
