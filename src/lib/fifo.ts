export interface FifoBatch {
  id: number;
  receiptDate: string;
  productId: number;
  quantity: number;
  unitCost: number;
  remainingQty?: number;
}

export interface FifoSale {
  id: number;
  saleDate: string;
  productId: number;
  quantity: number;
  unitPrice: number;
  commission: number;
  logistics: number;
  advertising: number;
  marketplace?: string;
}

export interface FifoAllocation {
  saleId: number;
  batchId: number;
  batchDate: string;
  quantity: number;
  unitCost: number;
  totalCost: number;
}

export interface CalculatedBatch extends FifoBatch {
  remainingQty: number;
  stockValue: number;
}

export interface CalculatedSale extends FifoSale {
  revenue: number;
  cogsFifo: number;
  totalExpenses: number;
  netProfit: number;
  marginPercent: number;
  allocations: FifoAllocation[];
}

export function calculateFifoLedger(
  rawBatches: FifoBatch[],
  rawSales: FifoSale[],
): {
  batches: CalculatedBatch[];
  sales: CalculatedSale[];
} {
  const batches = [...rawBatches]
    .sort(
      (left, right) =>
        left.receiptDate.localeCompare(right.receiptDate) || left.id - right.id,
    )
    .map((batch) => ({
      ...batch,
      remainingQty: batch.quantity,
      stockValue: 0,
    }));

  const sales = [...rawSales]
    .sort(
      (left, right) =>
        left.saleDate.localeCompare(right.saleDate) || left.id - right.id,
    )
    .map((sale): CalculatedSale => {
      let quantityToAllocate = sale.quantity;
      const allocations: FifoAllocation[] = [];

      for (const batch of batches) {
        if (
          batch.productId !== sale.productId ||
          batch.receiptDate > sale.saleDate ||
          batch.remainingQty <= 0
        ) {
          continue;
        }

        const quantity = Math.min(quantityToAllocate, batch.remainingQty);
        if (quantity <= 0) continue;

        allocations.push({
          saleId: sale.id,
          batchId: batch.id,
          batchDate: batch.receiptDate,
          quantity,
          unitCost: batch.unitCost,
          totalCost: quantity * batch.unitCost,
        });
        batch.remainingQty -= quantity;
        quantityToAllocate -= quantity;
        if (quantityToAllocate === 0) break;
      }

      if (quantityToAllocate > 0) {
        throw new Error(
          `Недостаточно остатка товара ${sale.productId} на дату ${sale.saleDate}: не хватает ${quantityToAllocate} шт. для продажи ${sale.id}.`,
        );
      }

      const cogsFifo = allocations.reduce(
        (total, allocation) => total + allocation.totalCost,
        0,
      );
      const revenue = sale.quantity * sale.unitPrice;
      const totalExpenses = sale.commission + sale.logistics + sale.advertising;
      const netProfit = revenue - cogsFifo - totalExpenses;

      return {
        ...sale,
        revenue,
        cogsFifo,
        totalExpenses,
        netProfit,
        marginPercent: revenue === 0 ? 0 : (netProfit / revenue) * 100,
        allocations,
      };
    });

  return {
    batches: batches.map((batch) => ({
      ...batch,
      stockValue: batch.remainingQty * batch.unitCost,
    })),
    sales,
  };
}