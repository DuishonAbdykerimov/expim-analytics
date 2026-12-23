import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { calculateFifoLedger } from "@/lib/fifo";

let database: Database.Database | undefined;

function seedDatabase(db: Database.Database) {
  const seed = db.transaction(() => {
    db.prepare(
      "INSERT INTO products (id, sku, name, ozon_sku, wb_nm_id) VALUES (?, ?, ?, ?, ?)",
    ).run(1, "SKU-A", "Товар А", null, null);
    db.prepare(
      "INSERT INTO products (id, sku, name, ozon_sku, wb_nm_id) VALUES (?, ?, ?, ?, ?)",
    ).run(2, "SKU-B", "Товар Б", null, null);

    const insertBatch = db.prepare(
      "INSERT INTO purchase_batches (id, receipt_date, product_id, quantity, unit_cost, remaining_qty) VALUES (?, ?, ?, ?, ?, ?)",
    );
    insertBatch.run(1, "2026-12-01", 1, 1, 800, 1);
    insertBatch.run(2, "2026-12-03", 1, 3, 1000, 3);
    insertBatch.run(3, "2026-12-04", 2, 5, 600, 5);

    const insertSale = db.prepare(
      "INSERT INTO sales (id, sale_date, marketplace, product_id, quantity, unit_price, commission, logistics, advertising, cogs_fifo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)",
    );
    insertSale.run(1, "2026-12-05", "Ozon", 1, 2, 1500, 300, 100, 150);
    insertSale.run(2, "2026-12-06", "WB", 1, 1, 1500, 150, 50, 100);
    insertSale.run(3, "2026-12-07", "Ozon", 2, 2, 1200, 240, 120, 80);
  });

  seed();
  recalculateAllFifo(db);
}

export function getDb(): Database.Database {
  if (database) return database;

  const dataDirectory = path.join(process.cwd(), "data");
  mkdirSync(dataDirectory, { recursive: true });
  const db = new Database(path.join(dataDirectory, "expim.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      ozon_sku TEXT,
      wb_nm_id TEXT
    );
    CREATE TABLE IF NOT EXISTS purchase_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      receipt_date TEXT NOT NULL,
      product_id INTEGER NOT NULL REFERENCES products(id),
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unit_cost REAL NOT NULL CHECK (unit_cost >= 0),
      remaining_qty INTEGER NOT NULL CHECK (remaining_qty >= 0)
    );
    CREATE TABLE IF NOT EXISTS sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_date TEXT NOT NULL,
      marketplace TEXT NOT NULL CHECK (marketplace IN ('Ozon', 'WB')),
      product_id INTEGER NOT NULL REFERENCES products(id),
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unit_price REAL NOT NULL CHECK (unit_price >= 0),
      commission REAL NOT NULL DEFAULT 0 CHECK (commission >= 0),
      logistics REAL NOT NULL DEFAULT 0 CHECK (logistics >= 0),
      advertising REAL NOT NULL DEFAULT 0 CHECK (advertising >= 0),
      cogs_fifo REAL NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS sale_batch_allocations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      batch_id INTEGER NOT NULL REFERENCES purchase_batches(id),
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unit_cost REAL NOT NULL,
      total_cost REAL NOT NULL
    );
  `);

  database = db;
  const productCount = db
    .prepare("SELECT COUNT(*) AS count FROM products")
    .get() as { count: number };
  if (productCount.count === 0) {
    seedDatabase(db);
  }
  return db;
}

export function recalculateAllFifo(db: Database.Database): void {
  const recalculate = db.transaction(() => {
    const rawBatches = db
      .prepare(
        "SELECT id, receipt_date AS receiptDate, product_id AS productId, quantity, unit_cost AS unitCost FROM purchase_batches",
      )
      .all() as {
      id: number;
      receiptDate: string;
      productId: number;
      quantity: number;
      unitCost: number;
    }[];
    const rawSales = db
      .prepare(
        "SELECT id, sale_date AS saleDate, product_id AS productId, quantity, unit_price AS unitPrice, commission, logistics, advertising, marketplace FROM sales",
      )
      .all() as {
      id: number;
      saleDate: string;
      productId: number;
      quantity: number;
      unitPrice: number;
      commission: number;
      logistics: number;
      advertising: number;
      marketplace: string;
    }[];
    const ledger = calculateFifoLedger(rawBatches, rawSales);

    db.prepare("DELETE FROM sale_batch_allocations").run();
    const insertAllocation = db.prepare(
      "INSERT INTO sale_batch_allocations (sale_id, batch_id, quantity, unit_cost, total_cost) VALUES (?, ?, ?, ?, ?)",
    );
    const updateBatch = db.prepare(
      "UPDATE purchase_batches SET remaining_qty = ? WHERE id = ?",
    );
    const updateSale = db.prepare(
      "UPDATE sales SET cogs_fifo = ? WHERE id = ?",
    );

    for (const batch of ledger.batches) {
      updateBatch.run(batch.remainingQty, batch.id);
    }
    for (const sale of ledger.sales) {
      updateSale.run(sale.cogsFifo, sale.id);
      for (const allocation of sale.allocations) {
        insertAllocation.run(
          allocation.saleId,
          allocation.batchId,
          allocation.quantity,
          allocation.unitCost,
          allocation.totalCost,
        );
      }
    }
  });

  recalculate();
}

export function resetDatabase(db: Database.Database): void {
  const reset = db.transaction(() => {
    db.prepare("DELETE FROM sale_batch_allocations").run();
    db.prepare("DELETE FROM sales").run();
    db.prepare("DELETE FROM purchase_batches").run();
    db.prepare("DELETE FROM products").run();
    db.exec("DELETE FROM sqlite_sequence WHERE name IN ('products', 'purchase_batches', 'sales', 'sale_batch_allocations')");
    seedDatabase(db);
  });
  reset();
}