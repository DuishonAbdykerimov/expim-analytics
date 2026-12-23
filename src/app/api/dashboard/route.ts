import { getDb, recalculateAllFifo, resetDatabase } from "@/lib/db";

const validDate = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
const validPositiveInteger = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) > 0;
const validAmount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

export async function GET(request: Request) {
  const db = getDb();
  const params = new URL(request.url).searchParams;
  const dateFrom = params.get("dateFrom");
  const dateTo = params.get("dateTo");
  const marketplace = params.get("marketplace") ?? "ALL";
  const conditions: string[] = [];
  const values: (string | number)[] = [];

  if (dateFrom && validDate(dateFrom)) {
    conditions.push("s.sale_date >= ?");
    values.push(dateFrom);
  }
  if (dateTo && validDate(dateTo)) {
    conditions.push("s.sale_date <= ?");
    values.push(dateTo);
  }
  if (marketplace === "Ozon" || marketplace === "WB") {
    conditions.push("s.marketplace = ?");
    values.push(marketplace);
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const sales = db
    .prepare(
      `SELECT s.id, s.sale_date AS saleDate, s.marketplace, s.product_id AS productId,
        p.name AS productName, p.sku, s.quantity, s.unit_price AS unitPrice,
        s.commission, s.logistics, s.advertising, s.cogs_fifo AS cogsFifo,
        s.quantity * s.unit_price AS revenue,
        s.commission + s.logistics + s.advertising AS totalExpenses,
        s.quantity * s.unit_price - s.cogs_fifo - s.commission - s.logistics - s.advertising AS netProfit
       FROM sales s JOIN products p ON p.id = s.product_id ${whereClause}
       ORDER BY s.sale_date DESC, s.id DESC`,
    )
    .all(...values) as Array<Record<string, string | number>>;
  const allocations = db
    .prepare(
      `SELECT a.sale_id AS saleId, b.receipt_date AS batch_date,
        a.quantity, a.unit_cost, a.batch_id AS batchId
       FROM sale_batch_allocations a
       JOIN purchase_batches b ON b.id = a.batch_id
       ORDER BY a.sale_id, b.receipt_date, b.id`,
    )
    .all() as Array<Record<string, string | number>>;
  const salesWithAllocations = sales.map((sale) => ({
    ...sale,
    allocations: allocations
      .filter((allocation) => allocation.saleId === sale.id)
      .map(({ batch_date, quantity, unit_cost, batchId }) => ({
        batch_id: batchId,
        batch_date,
        quantity,
        unit_cost,
      })),
  }));
  const totals = sales.reduce<{
    totalRevenue: number;
    totalCogs: number;
    totalExpenses: number;
    totalProfit: number;
  }>(
    (result, sale) => ({
      totalRevenue: result.totalRevenue + Number(sale.revenue),
      totalCogs: result.totalCogs + Number(sale.cogsFifo),
      totalExpenses: result.totalExpenses + Number(sale.totalExpenses),
      totalProfit: result.totalProfit + Number(sale.netProfit),
    }),
    { totalRevenue: 0, totalCogs: 0, totalExpenses: 0, totalProfit: 0 },
  );
  const stockRow = db
    .prepare(
      "SELECT COALESCE(SUM(remaining_qty * unit_cost), 0) AS stockValue FROM purchase_batches",
    )
    .get() as { stockValue: number } | undefined;
  const stockValue = stockRow?.stockValue ?? 0;

  return Response.json({
    kpi: {
      ...totals,
      totalMargin:
        totals.totalRevenue === 0
          ? 0
          : (totals.totalProfit / totals.totalRevenue) * 100,
      stockValue,
    },
    products: db
      .prepare("SELECT id, sku, name, ozon_sku AS ozonSku, wb_nm_id AS wbNmId FROM products ORDER BY id")
      .all(),
    batches: db
      .prepare(
        `SELECT b.id, b.receipt_date AS receiptDate, b.product_id AS productId,
          p.name AS productName, p.sku, b.quantity, b.unit_cost AS unitCost,
          b.remaining_qty AS remainingQty, b.remaining_qty * b.unit_cost AS stockValue
         FROM purchase_batches b JOIN products p ON p.id = b.product_id
         ORDER BY b.receipt_date DESC, b.id DESC`,
      )
      .all(),
    sales: salesWithAllocations,
  });
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Некорректный JSON запроса." }, { status: 400 });
  }

  const db = getDb();
  try {
    if (body.type === "reset") {
      resetDatabase(db);
      return Response.json({ ok: true });
    }

    if (body.type === "batch") {
      if (
        !validDate(body.receiptDate) ||
        !validPositiveInteger(body.productId) ||
        !validPositiveInteger(body.quantity) ||
        !validAmount(body.unitCost)
      ) {
        return Response.json({ error: "Проверьте дату, товар, количество и цену закупки." }, { status: 400 });
      }
      const addBatch = db.transaction(() => {
        db.prepare(
          "INSERT INTO purchase_batches (receipt_date, product_id, quantity, unit_cost, remaining_qty) VALUES (?, ?, ?, ?, ?)",
        ).run(body.receiptDate, body.productId, body.quantity, body.unitCost, body.quantity);
        recalculateAllFifo(db);
      });
      addBatch();
      return Response.json({ ok: true });
    }

    if (body.type === "sale") {
      if (
        !validDate(body.saleDate) ||
        !validPositiveInteger(body.productId) ||
        !validPositiveInteger(body.quantity) ||
        !validAmount(body.unitPrice) ||
        !["Ozon", "WB"].includes(String(body.marketplace)) ||
        !validAmount(body.commission) ||
        !validAmount(body.logistics) ||
        !validAmount(body.advertising)
      ) {
        return Response.json({ error: "Проверьте дату, площадку, товар, количество и суммы продажи." }, { status: 400 });
      }
      const addSale = db.transaction(() => {
        db.prepare(
          `INSERT INTO sales (sale_date, marketplace, product_id, quantity, unit_price,
            commission, logistics, advertising, cogs_fifo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        ).run(
          body.saleDate,
          body.marketplace,
          body.productId,
          body.quantity,
          body.unitPrice,
          body.commission,
          body.logistics,
          body.advertising,
        );
        recalculateAllFifo(db);
      });
      addSale();
      return Response.json({ ok: true });
    }

    return Response.json({ error: "Неизвестный тип операции." }, { status: 400 });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось сохранить операцию." },
      { status: 400 },
    );
  }
}