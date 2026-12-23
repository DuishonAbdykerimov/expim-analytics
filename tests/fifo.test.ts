import { describe, expect, it } from "vitest";
import { calculateFifoLedger } from "../src/lib/fifo";
import type { FifoBatch, FifoSale } from "../src/lib/fifo";

const batches: FifoBatch[] = [
  { id: 1, receiptDate: "2026-12-01", productId: 1, quantity: 1, unitCost: 800 },
  { id: 2, receiptDate: "2026-12-03", productId: 1, quantity: 3, unitCost: 1000 },
  { id: 3, receiptDate: "2026-12-04", productId: 2, quantity: 5, unitCost: 600 },
];

const sales: FifoSale[] = [
  {
    id: 1,
    saleDate: "2026-12-05",
    marketplace: "Ozon",
    productId: 1,
    quantity: 2,
    unitPrice: 1500,
    commission: 300,
    logistics: 100,
    advertising: 150,
  },
  {
    id: 2,
    saleDate: "2026-12-06",
    marketplace: "WB",
    productId: 1,
    quantity: 1,
    unitPrice: 1500,
    commission: 150,
    logistics: 50,
    advertising: 100,
  },
  {
    id: 3,
    saleDate: "2026-12-07",
    marketplace: "Ozon",
    productId: 2,
    quantity: 2,
    unitPrice: 1200,
    commission: 240,
    logistics: 120,
    advertising: 80,
  },
];

describe("calculateFifoLedger", () => {
  it("allocates one sale across the oldest batches first", () => {
    const result = calculateFifoLedger(batches, [sales[0]]);

    expect(result.sales[0].cogsFifo).toBe(1800);
    expect(result.sales[0].allocations.map(({ quantity, unitCost }) => [quantity, unitCost])).toEqual([
      [1, 800],
      [1, 1000],
    ]);
  });

  it("recalculates batch balances and total stock value", () => {
    const result = calculateFifoLedger(batches, sales);

    expect(result.batches.map(({ remainingQty }) => remainingQty)).toEqual([0, 1, 3]);
    expect(result.batches.reduce((total, batch) => total + batch.stockValue, 0)).toBe(2800);
  });

  it("calculates profit and margin after marketplace expenses", () => {
    const result = calculateFifoLedger(batches, sales);
    const revenue = result.sales.reduce((total, sale) => total + sale.revenue, 0);
    const profit = result.sales.reduce((total, sale) => total + sale.netProfit, 0);

    expect(result.sales.reduce((total, sale) => total + sale.cogsFifo, 0)).toBe(4000);
    expect(result.sales.reduce((total, sale) => total + sale.totalExpenses, 0)).toBe(1290);
    expect(revenue).toBe(6900);
    expect(profit).toBe(1610);
    expect((profit / revenue) * 100).toBeCloseTo(23.33, 2);
  });

  it("recalculates later sales after a backdated batch and rejects shortages", () => {
    const backdatedBatch: FifoBatch = {
      id: 4,
      receiptDate: "2026-12-02",
      productId: 1,
      quantity: 1,
      unitCost: 500,
    };
    const result = calculateFifoLedger([...batches, backdatedBatch], sales);

    expect(result.sales[0].cogsFifo).toBe(1300);
    expect(result.sales[0].allocations.map(({ batchId }) => batchId)).toEqual([1, 4]);
    expect(result.sales[1].cogsFifo).toBe(1000);
    expect(() =>
      calculateFifoLedger(batches, [
        { ...sales[0], quantity: 10 },
      ]),
    ).toThrow(/Недостаточно остатка/);
  });
});