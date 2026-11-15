# Схема БД, запити й помилки

Джерело істини для структури: [spec.md](../spec.md) (розділ 3). SQL Server, доступ лише через `src/db` (ADR-0003). Усі запити параметризовані (`@name`), конкатенації рядків немає.

## 1. Схема (T-SQL)

```sql
CREATE TABLE dbo.Users (
  id           BIGINT IDENTITY(1,1) PRIMARY KEY,
  name         NVARCHAR(100) NOT NULL,
  email        NVARCHAR(254) NOT NULL,
  passwordHash NVARCHAR(255) NOT NULL,
  role         VARCHAR(16)   NOT NULL DEFAULT 'user'
               CHECK (role IN ('user','moderator','admin')),
  createdAt    DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT UQ_Users_email UNIQUE (email)
);

CREATE TABLE dbo.Organizations (
  id                 BIGINT IDENTITY(1,1) PRIMARY KEY,
  name               NVARCHAR(200) NOT NULL,
  verificationStatus VARCHAR(16)   NOT NULL DEFAULT 'pending'
                     CHECK (verificationStatus IN ('pending','verified','rejected'))
);

CREATE TABLE dbo.OrganizationMembers (
  organizationId BIGINT NOT NULL REFERENCES dbo.Organizations(id),
  userId         BIGINT NOT NULL REFERENCES dbo.Users(id),
  PRIMARY KEY (organizationId, userId)
);

CREATE TABLE dbo.Categories (
  id   BIGINT IDENTITY(1,1) PRIMARY KEY,
  name NVARCHAR(100) NOT NULL UNIQUE
);

CREATE TABLE dbo.UserInterests (
  userId     BIGINT NOT NULL REFERENCES dbo.Users(id),
  categoryId BIGINT NOT NULL REFERENCES dbo.Categories(id),
  PRIMARY KEY (userId, categoryId)
);

CREATE TABLE dbo.Publications (
  id              BIGINT IDENTITY(1,1) PRIMARY KEY,
  authorId        BIGINT NOT NULL REFERENCES dbo.Users(id),
  organizationId  BIGINT NULL REFERENCES dbo.Organizations(id),
  categoryId      BIGINT NOT NULL REFERENCES dbo.Categories(id),
  title           NVARCHAR(200)  NOT NULL,
  description     NVARCHAR(MAX)  NOT NULL,
  status          VARCHAR(16)    NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('draft','pending','published','rejected','hidden','completed')),
  location        NVARCHAR(200)  NULL,
  startsAt        DATETIME2(0)   NULL,
  durationMinutes INT            NULL CHECK (durationMinutes > 0),
  idempotencyKey  VARCHAR(64)    NULL,
  createdAt       DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
  updatedAt       DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_Publications_feed
  ON dbo.Publications (status, categoryId, startsAt)
  INCLUDE (title, location, organizationId);
CREATE UNIQUE INDEX UX_Publications_idempotency
  ON dbo.Publications (authorId, idempotencyKey) WHERE idempotencyKey IS NOT NULL;

CREATE TABLE dbo.Applications (
  id            BIGINT IDENTITY(1,1) PRIMARY KEY,
  publicationId BIGINT NOT NULL REFERENCES dbo.Publications(id),
  userId        BIGINT NOT NULL REFERENCES dbo.Users(id),
  status        VARCHAR(16)  NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','accepted','rejected','cancelled')),
  createdAt     DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE UNIQUE INDEX UX_Applications_active
  ON dbo.Applications (publicationId, userId) WHERE status IN ('pending','accepted');

CREATE TABLE dbo.Reports (
  id            BIGINT IDENTITY(1,1) PRIMARY KEY,
  publicationId BIGINT NOT NULL REFERENCES dbo.Publications(id),
  reporterId    BIGINT NOT NULL REFERENCES dbo.Users(id),
  reason        NVARCHAR(500) NOT NULL,
  status        VARCHAR(16)   NOT NULL DEFAULT 'open'
                CHECK (status IN ('open','resolved','dismissed')),
  createdAt     DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE TABLE dbo.ModerationActions (
  id            BIGINT IDENTITY(1,1) PRIMARY KEY,
  publicationId BIGINT NOT NULL REFERENCES dbo.Publications(id),
  moderatorId   BIGINT NOT NULL REFERENCES dbo.Users(id),
  action        VARCHAR(16)  NOT NULL CHECK (action IN ('approve','reject','hide')),
  createdAt     DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE TABLE dbo.SafetyCheckIns (
  id            BIGINT IDENTITY(1,1) PRIMARY KEY,
  userId        BIGINT NOT NULL REFERENCES dbo.Users(id),
  publicationId BIGINT NOT NULL REFERENCES dbo.Publications(id),
  status        VARCHAR(16)  NOT NULL DEFAULT 'scheduled'
                CHECK (status IN ('scheduled','ok','problem','expired')),
  scheduledAt   DATETIME2(0) NOT NULL,
  respondedAt   DATETIME2(0) NULL
);

CREATE TABLE dbo.Notifications (
  id         BIGINT IDENTITY(1,1) PRIMARY KEY,
  userId     BIGINT NOT NULL REFERENCES dbo.Users(id),
  type       VARCHAR(40) NOT NULL,
  entityType VARCHAR(40) NOT NULL,
  entityId   BIGINT      NOT NULL,
  status     VARCHAR(16) NOT NULL DEFAULT 'unread' CHECK (status IN ('unread','read')),
  createdAt  DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_Notifications_user ON dbo.Notifications (userId, status, createdAt DESC);

CREATE TABLE dbo.Sources (
  id      BIGINT IDENTITY(1,1) PRIMARY KEY,
  name    NVARCHAR(100) NOT NULL,
  url     NVARCHAR(500) NOT NULL,
  enabled BIT NOT NULL DEFAULT 1
);

CREATE TABLE dbo.ImportedItems (
  id            BIGINT IDENTITY(1,1) PRIMARY KEY,
  sourceId      BIGINT NOT NULL REFERENCES dbo.Sources(id),
  externalId    NVARCHAR(200) NOT NULL,
  publicationId BIGINT NULL REFERENCES dbo.Publications(id),
  CONSTRAINT UQ_ImportedItems_source_external UNIQUE (sourceId, externalId)
);
```

## 2. Ключові запити

**Стрічка (S3), один запит, без N+1:**

```sql
SELECT p.id, p.title, p.location, p.startsAt,
       c.name AS categoryName, o.name AS organizationName
FROM dbo.Publications AS p
JOIN dbo.Categories AS c ON c.id = p.categoryId
LEFT JOIN dbo.Organizations AS o ON o.id = p.organizationId
WHERE p.status = 'published'
  AND (@categoryId IS NULL OR p.categoryId = @categoryId)
  AND (@q IS NULL OR p.title LIKE '%' + @q + '%')
  AND (@from IS NULL OR p.startsAt >= @from)
ORDER BY p.startsAt, p.id
OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY;
```

![alt text](evidence/db/image.png)

**Подати заявку (S5), одна транзакція:**

```sql
BEGIN TRAN;
  SELECT status, authorId FROM dbo.Publications WITH (UPDLOCK, HOLDLOCK) WHERE id = @publicationId;
  -- сервіс: рядка немає → NOT_FOUND; status <> 'published' → CONFLICT
  INSERT dbo.Applications (publicationId, userId) OUTPUT inserted.id VALUES (@publicationId, @userId);
  INSERT dbo.Notifications (userId, type, entityType, entityId)
    VALUES (@authorId, 'application_received', 'application', @applicationId);
COMMIT;
```

![alt text](evidence/db/image-1.png)

**Рішення модератора (S8):**

```sql
BEGIN TRAN;
  UPDATE dbo.Publications
     SET status = @newStatus, updatedAt = SYSUTCDATETIME()
   WHERE id = @publicationId AND status = 'pending';
  -- @@ROWCOUNT = 0 → CONFLICT (не в черзі) або NOT_FOUND
  INSERT dbo.ModerationActions (publicationId, moderatorId, action)
    VALUES (@publicationId, @moderatorId, @action);
  INSERT dbo.Notifications (userId, type, entityType, entityId)
    VALUES (@authorId, 'moderation_decision', 'publication', @publicationId);
COMMIT;
```

![alt text](evidence/db/image-2.png)
![alt text](evidence/db/image-3.png)
**Імпорт (S9), одна транзакція на запис:**
![alt text](evidence/db/image-4.png)

```sql
BEGIN TRAN;
  INSERT dbo.Publications (authorId, categoryId, title, description, status)
    OUTPUT inserted.id VALUES (@systemUserId, @categoryId, @title, @description, 'pending');
  INSERT dbo.ImportedItems (sourceId, externalId, publicationId)
    VALUES (@sourceId, @externalId, @publicationId);
COMMIT;
-- помилка 2627 (дубль) → ROLLBACK, запис рахується як skipped
```

**Заявки автора (S6), з іменами одним JOIN:**

```sql
SELECT a.id, a.status, a.createdAt, u.id AS userId, u.name
FROM dbo.Applications AS a
JOIN dbo.Users AS u ON u.id = a.userId
JOIN dbo.Publications AS p ON p.id = a.publicationId
WHERE a.publicationId = @publicationId AND p.authorId = @currentUserId
ORDER BY a.createdAt;
```

![alt text](evidence/db/image-5.png)
![alt text](evidence/db/image-6.png)

## 3. Збої БД і реакція

| Ситуація                            | Ознака (`mssql`)                            | Реакція                                                                            |
| ----------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------- |
| Дубль унікального ключа             | `number` 2627 або 2601                      | `CONFLICT` 409 (для імпорту — `skipped`)                                           |
| Порушення зовнішнього ключа / CHECK | `number` 547                                | `VALIDATION_ERROR` 400                                                             |
| Взаємоблокування                    | `number` 1205                               | повтор усієї транзакції до 3 разів із паузою 100/300/900 мс                        |
| Таймаут або обрив з'єднання         | `code` `ETIMEOUT`, `ESOCKET`, `ECONNCLOSED` | читання: до 3 повторів; запис: лише ідемпотентний; далі `UPSTREAM_UNAVAILABLE` 503 |
| БД недоступна при старті            | помилка `SELECT SYSDATETIME()`              | застосунок завершується з кодом 1 одразу                                           |

Повторювати можна лише ідемпотентні операції: читання, запис із `Idempotency-Key`, запис із природним унікальним ключем (заявка, імпорт).

## 4. N+1

**Де виникає:** у стрічці й списку заявок, якщо назву категорії, організацію чи ім'я користувача діставати окремим запитом для кожного рядка (1 + N запитів).

**Як ловимо:** тест AC-14 рахує SQL-запити для стрічки з 5 і з 50 публікацій, кількість має бути однаковою.

**Виправлення:** `JOIN` у запитах стрічки й заявок (розділ 2) замість запиту на кожен рядок.
