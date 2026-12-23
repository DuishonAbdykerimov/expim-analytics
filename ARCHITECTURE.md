# Задание №1 — Архитектура и структура данных

## Назначение и текущая граница

EXPIM собирает операции маркетплейсов, сопоставляет внешние карточки внутренним товарам и рассчитывает управленческую себестоимость FIFO. Расчёт должен быть повторяемым и объяснимым до конкретной партии закупки.

**В прототипе реализованы:** SQLite, `PRODUCTS`, `PURCHASE_BATCHES`, `SALES`, `SALE_BATCH_ALLOCATIONS`, чистое FIFO-ядро, API и Web Dashboard. Реальные интеграции, `RAW_EVENTS`, отдельные `MARKETPLACE_LISTINGS` и `MARKETPLACE_EXPENSES`, фоновые очереди и аналитические витрины ниже описаны как целевая архитектура, а не как существующий код.

## Системная архитектура

```mermaid
flowchart LR
    Ozon[Ozon Seller API / webhooks]
    WB[Wildberries API / webhooks]
    Adapters[Адаптеры площадок<br/>пагинация · лимиты · retry]
    Raw[(Идемпотентный слой<br/>RAW_EVENTS + payload_hash)]
    Mapping[Нормализация и маппинг<br/>внешний артикул → внутренний SKU]
    Facts[(Операционные факты<br/>товары · партии · продажи · расходы)]
    FIFO[Чистое ядро FIFO Ledger<br/>детерминированный replay]
    Mart[(Аналитические витрины<br/>daily_sku_mart · сверки)]
    API[Dashboard API]
    UI[Web Dashboard]
    Future[Будущие модули<br/>возвраты · налоги · хранение]
    AI[ИИ-ассистенты<br/>прогнозирование · подсказки]

    Ozon --> Adapters
    WB --> Adapters
    Adapters --> Raw --> Mapping --> Facts
    Facts --> FIFO
    FIFO --> Facts
    Facts --> Mart --> API --> UI
    Mart --> Future
    Mart --> AI
    Future --> Facts
```

Адаптеры получают данные и сохраняют исходное событие. Нормализатор разрешает внешний SKU через таблицу карточек, после чего операции попадают во внутренние факты. FIFO не зависит от API маркетплейсов и UI. Витрины строятся только после успешного атомарного пересчёта.

## ER-модель

Диаграмма показывает целевую реляционную модель. `RAW_EVENTS` включён для идемпотентного ingestion. В текущем прототипе идентификаторы площадок пока представлены nullable-полями `ozon_sku` и `wb_nm_id` в `PRODUCTS`, а комиссия, логистика и реклама размещены в `SALES`.

```mermaid
erDiagram
    PRODUCTS {
        int id PK
        string sku UK
        string name
        datetime created_at
    }
    MARKETPLACE_LISTINGS {
        int id PK
        int product_id FK
        string marketplace
        string external_sku
        string nm_id
        string offer_id
        string status
    }
    PURCHASE_BATCHES {
        int id PK
        int product_id FK
        date receipt_date
        decimal quantity
        decimal unit_cost
        decimal remaining_qty
        string source_document
    }
    SALES {
        int id PK
        int product_id FK
        int listing_id FK
        string marketplace
        string external_sale_id
        datetime sale_date
        decimal quantity
        decimal unit_price
        decimal cogs_fifo
        string status
    }
    SALE_BATCH_ALLOCATIONS {
        int id PK
        int sale_id FK
        int batch_id FK
        decimal quantity
        decimal unit_cost
        decimal total_cost
    }
    MARKETPLACE_EXPENSES {
        int id PK
        int product_id FK
        int sale_id FK
        string marketplace
        string external_event_id
        datetime expense_date
        string expense_type
        decimal amount
        string currency
    }
    RAW_EVENTS {
        int id PK
        string marketplace
        string event_type
        string external_event_id
        string payload_hash
        json payload
        datetime received_at
        string processing_status
    }

    PRODUCTS ||--o{ MARKETPLACE_LISTINGS : "имеет карточки"
    PRODUCTS ||--o{ PURCHASE_BATCHES : "пополняется"
    PRODUCTS ||--o{ SALES : "реализуется"
    MARKETPLACE_LISTINGS ||--o{ SALES : "идентифицирует"
    SALES ||--o{ SALE_BATCH_ALLOCATIONS : "списывает"
    PURCHASE_BATCHES ||--o{ SALE_BATCH_ALLOCATIONS : "источник COGS"
    PRODUCTS ||--o{ MARKETPLACE_EXPENSES : "несёт расходы"
    SALES o|--o{ MARKETPLACE_EXPENSES : "имеет начисления"
```

### Ключи и ограничения

- `PRODUCTS.sku` уникален внутри системы. Один `PRODUCTS` может иметь несколько `MARKETPLACE_LISTINGS`; внешний артикул уникален в пределах площадки: `UNIQUE(marketplace, external_sku)`.
- События дедуплицируются ключом `UNIQUE(marketplace, event_type, external_event_id)`; сумма или дата сами по себе не являются надёжным ключом.
- Аллокации обязаны принадлежать продаже и партии одного товара. `SUM(allocation.quantity)` равна количеству продажи, `SUM(total_cost)` равна `cogs_fifo`.
- Для точных сумм production-хранилище использует целые копейки либо `NUMERIC`; двоичный `float` не подходит для финансового регистра.
- Для возвратов, брака и утерь production-модель должна иметь журнал движений запаса; `remaining_qty` тогда становится пересчитываемой проекцией движений.

## Инженерные решения

### Поступления, продажи и расходы

Поступление создаёт партию с датой, количеством и закупочной стоимостью. Продажа ссылается на внутренний SKU и карточку площадки. FIFO создаёт одну или несколько строк `SALE_BATCH_ALLOCATIONS`; их стоимость образует COGS продажи. Комиссия, логистика и реклама являются расходами маркетплейса, а не изменением закупочной стоимости партии. В целевой схеме расходы хранятся отдельно, чтобы сохранять исходные начисления и классифицировать их по типу. В прототипе три суммы расходов пока находятся непосредственно в `SALES`.

### Поздние изменения и FIFO replay

Если площадка исправляет операцию задним числом, сохраняются исходное событие и новый `payload_hash`; нормализованные факты помечаются затронутыми. Пересчёт начинается с самой ранней изменённой даты для соответствующего SKU и проходит хронологически. Партия участвует в продаже только при `receipt_date <= sale_date`: более поздняя закупка не может покрыть раннюю продажу. Ранняя закупка может изменить COGS следующих продаж и стоимость остатков.

Факты, аллокации, COGS и остатки обновляются в одной транзакции. При нехватке товара транзакция откатывается. После commit перестраиваются затронутые дни витрины и инвалидируется их кэш. Текущий прототип пересчитывает все продажи и партии одной транзакцией; для масштабирования replay ограничивается затронутыми SKU и временем.

### Подключение расширений

- Новая площадка добавляет адаптер и listing-строки, но передаёт нормализованные факты в общий ledger.
- Возвраты, налоги и хранение подключаются как дополнительные типы фактов/расходов, не как условные ветви в коде конкретного API.
- Витрины дают единый read-модельный слой Dashboard, прогнозированию и ИИ. ИИ может предлагать действие на подтверждение, но не должен напрямую менять аллокации и проведённые факты.
- Переход на PostgreSQL или аналитическое хранилище меняет инфраструктурный адаптер и миграции, но не чистую функцию FIFO.