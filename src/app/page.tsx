"use client";

import { ArrowDownToLine, ArrowUpRight, Boxes, LoaderCircle, PackageCheck, Percent, ReceiptText, RotateCcw, TrendingUp, Wallet } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

type Dashboard = {
  kpi: { totalRevenue: number; totalCogs: number; totalExpenses: number; totalProfit: number; totalMargin: number; stockValue: number };
  products: Array<{ id: number; sku: string; name: string }>;
  batches: Array<{ id: number; receiptDate: string; productName: string; sku: string; quantity: number; unitCost: number; remainingQty: number; stockValue: number }>;
  sales: Array<{ id: number; saleDate: string; marketplace: string; productName: string; sku: string; quantity: number; revenue: number; cogsFifo: number; totalExpenses: number; netProfit: number; allocations: Array<{ batch_id: number; batch_date: string; quantity: number; unit_cost: number }> }>;
};

const rubles = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 });
const numbers = new Intl.NumberFormat("ru-RU");
const percentages = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const initialFilters = { marketplace: "ALL", dateFrom: "2026-12-01", dateTo: "2026-12-31" };
const metrics = [
  { key: "totalRevenue", label: "Выручка", icon: Wallet, tone: "mint" },
  { key: "totalCogs", label: "Себестоимость FIFO", icon: PackageCheck, tone: "blue" },
  { key: "totalExpenses", label: "Расходы МП", icon: ReceiptText, tone: "amber" },
  { key: "totalProfit", label: "Чистая прибыль", icon: TrendingUp, tone: "green" },
  { key: "totalMargin", label: "Маржинальность", icon: Percent, tone: "coral" },
  { key: "stockValue", label: "Деньги в остатках", icon: Boxes, tone: "slate" },
] as const;

export default function Home() {
  const [filters, setFilters] = useState(initialFilters);
  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    fetch(`/api/dashboard?${new URLSearchParams(filters)}`)
      .then(async (response) => {
        if (!response.ok) throw new Error("Не удалось загрузить данные.");
        return (await response.json()) as Dashboard;
      })
      .then((result) => { if (active) setData(result); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : "Ошибка загрузки."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [filters]);

  async function submitOperation(event: FormEvent<HTMLFormElement>, type: "batch" | "sale") {
    event.preventDefault();
    const form = event.currentTarget;
    const payload: Record<string, string | number> = { type };
    for (const [key, value] of new FormData(form).entries()) {
      const raw = String(value);
      payload[key] = ["productId", "quantity", "unitCost", "unitPrice", "commission", "logistics", "advertising"].includes(key) ? Number(raw) : raw;
    }
    setError(""); setNotice(""); setSaving(type);
    try {
      const response = await fetch("/api/dashboard", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Не удалось сохранить операцию.");
      form.reset();
      const refreshed = await fetch(`/api/dashboard?${new URLSearchParams(filters)}`);
      if (!refreshed.ok) throw new Error("Операция сохранена, но дашборд не обновился.");
      setData((await refreshed.json()) as Dashboard);
      setNotice(type === "batch" ? "Поступление добавлено, FIFO пересчитан." : "Продажа добавлена, FIFO пересчитан.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось сохранить операцию."); }
    finally { setSaving(""); }
  }

  async function resetData() {
    setSaving("reset"); setError(""); setNotice("");
    try {
      const response = await fetch("/api/dashboard", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "reset" }) });
      if (!response.ok) throw new Error("Не удалось восстановить тестовые данные.");
      setFilters(initialFilters);
      const refreshed = await fetch(`/api/dashboard?${new URLSearchParams(initialFilters)}`);
      if (!refreshed.ok) throw new Error("Не удалось загрузить тестовые данные.");
      setData((await refreshed.json()) as Dashboard); setNotice("Тестовые данные восстановлены.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось выполнить сброс."); }
    finally { setSaving(""); }
  }

  return <main className="workspace">
    <header className="topbar"><a className="brand" href="#overview"><span className="brand-mark">e<span>.</span></span><span className="brand-name">expim<span> / аналитика</span></span></a><div className="topbar-actions"><span className="period-label"><i className="live-dot" /> Управленческий учёт</span><button className="button button-quiet" onClick={resetData} disabled={saving === "reset"}>{saving === "reset" ? <LoaderCircle className="spin" size={16} /> : <RotateCcw size={16} />}Сбросить к тестовым данным</button></div></header>
    <div className="content" id="overview">
      <section className="page-heading"><div><p className="eyebrow">ФИНАНСЫ <span>/</span> ОБЗОР</p><h1>Показатели бизнеса</h1><p className="heading-subtitle">Выручка, расходы и себестоимость по методу FIFO</p></div><span className="updated-indicator"><i className="live-dot" /> Данные обновляются автоматически</span></section>
      <section className="filterbar" aria-label="Фильтры отчёта"><div className="filter-label">ФИЛЬТРЫ<i /></div><label className="filter-control"><span>Площадка</span><select value={filters.marketplace} onChange={(event) => setFilters({ ...filters, marketplace: event.target.value })}><option value="ALL">Все площадки</option><option value="Ozon">Ozon</option><option value="WB">Wildberries</option></select></label><label className="filter-control"><span>С даты</span><input type="date" value={filters.dateFrom} onChange={(event) => setFilters({ ...filters, dateFrom: event.target.value })} /></label><label className="filter-control"><span>По дату</span><input type="date" value={filters.dateTo} onChange={(event) => setFilters({ ...filters, dateTo: event.target.value })} /></label><span className="filter-hint">Остатки показаны по всем партиям</span></section>
      {error && <p className="feedback feedback-error" role="alert">{error}</p>}{notice && <p className="feedback feedback-success" role="status">{notice}</p>}
      <section className="kpi-grid" aria-label="Ключевые показатели">{metrics.map(({ key, label, icon: Icon, tone }) => <article className="kpi-card" key={key}><div className="kpi-topline"><span>{label}</span><span className={`kpi-icon ${tone}`}><Icon size={17} strokeWidth={1.8} /></span></div><strong className="kpi-value">{loading && !data ? <span className="loading-bar" /> : key === "totalMargin" ? `${percentages.format(data?.kpi[key] ?? 0)}%` : rubles.format(data?.kpi[key] ?? 0)}</strong><span className="kpi-footnote">{key === "totalMargin" ? "от выручки" : key === "stockValue" ? "по закупочной цене" : "за выбранный период"}</span></article>)}</section>
      <section className="section-block"><div className="section-heading"><div><p className="eyebrow">ДЕНЬГИ В ДВИЖЕНИИ</p><h2>Продажи и прибыль</h2></div><span className="row-count">{data?.sales.length ?? 0} операций</span></div><div className="table-wrap"><table className="data-table sales-table"><thead><tr><th>Дата / операция</th><th>Товар</th><th>Площадка</th><th className="align-right">Шт.</th><th className="align-right">Выручка</th><th className="align-right">Себестоимость</th><th className="align-right">Расходы МП</th><th className="align-right">Прибыль</th><th>Разбивка по партиям (FIFO)</th></tr></thead><tbody>
        {data?.sales.map((sale) => <tr key={sale.id}><td><span className="date-main">{sale.saleDate}</span><span className="sub-cell">Продажа #{sale.id}</span></td><td><span className="product-name">{sale.productName}</span><span className="sub-cell">{sale.sku}</span></td><td><span className={`marketplace marketplace-${sale.marketplace.toLowerCase()}`}>{sale.marketplace}</span></td><td className="align-right numeric">{numbers.format(sale.quantity)}</td><td className="align-right numeric">{rubles.format(sale.revenue)}</td><td className="align-right numeric">{rubles.format(sale.cogsFifo)}</td><td className="align-right numeric">{rubles.format(sale.totalExpenses)}</td><td className="align-right numeric profit-value">{rubles.format(sale.netProfit)}</td><td className="allocation-cell">{sale.allocations.map((allocation, index) => <span className="allocation-line" key={`${sale.id}-${allocation.batch_id}-${index}`}><span className="batch-tag">П{allocation.batch_id}</span>{allocation.batch_date} · {allocation.quantity} шт. × {rubles.format(allocation.unit_cost)}</span>)}</td></tr>)}
        {!loading && data?.sales.length === 0 && <tr><td className="empty-state" colSpan={9}>За выбранный период продаж нет.</td></tr>}
      </tbody></table></div></section>
      <section className="section-block stock-section"><div className="section-heading"><div><p className="eyebrow">ЗАПАСЫ</p><h2>Поступления и остатки</h2></div><div className="stock-total"><span>На складе</span><strong>{rubles.format(data?.kpi.stockValue ?? 0)}</strong></div></div><div className="table-wrap"><table className="data-table batch-table"><thead><tr><th>Партия</th><th>Дата поступления</th><th>Товар</th><th className="align-right">Принято, шт.</th><th className="align-right">Закупка / шт.</th><th className="align-right">Остаток, шт.</th><th className="align-right">Стоимость остатка</th></tr></thead><tbody>
        {data?.batches.map((batch) => <tr key={batch.id}><td><span className="batch-tag">П{batch.id}</span></td><td>{batch.receiptDate}</td><td><span className="product-name">{batch.productName}</span><span className="sub-cell">{batch.sku}</span></td><td className="align-right numeric">{numbers.format(batch.quantity)}</td><td className="align-right numeric">{rubles.format(batch.unitCost)}</td><td className="align-right numeric"><span className={batch.remainingQty > 0 ? "stock-qty" : "depleted-qty"}>{numbers.format(batch.remainingQty)}</span></td><td className="align-right numeric">{rubles.format(batch.stockValue)}</td></tr>)}
        {!loading && data?.batches.length === 0 && <tr><td className="empty-state" colSpan={7}>Поступлений пока нет.</td></tr>}
      </tbody></table></div></section>
      <section className="operations-section"><div className="section-heading"><div><p className="eyebrow">УЧЁТ ОПЕРАЦИЙ</p><h2>Добавить операцию</h2></div><span className="operation-note"><ArrowUpRight size={15} /> FIFO перестроится с учётом даты операции</span></div><div className="forms-grid">
        <form className="operation-form" onSubmit={(event) => submitOperation(event, "batch")}><div className="form-heading"><span className="form-icon form-icon-batch"><ArrowDownToLine size={17} /></span><div><h3>Добавить поступление (партию)</h3><p>Новая партия товара</p></div></div><div className="form-fields"><label className="field"><span>Товар</span><select name="productId" required defaultValue="1">{data?.products.map((product) => <option value={product.id} key={product.id}>{product.name} · {product.sku}</option>)}</select></label><label className="field"><span>Дата поступления</span><input name="receiptDate" type="date" defaultValue="2026-12-08" required /></label><label className="field"><span>Количество, шт.</span><input name="quantity" type="number" min="1" step="1" placeholder="0" required /></label><label className="field"><span>Закупочная цена, ₽ / шт.</span><input name="unitCost" type="number" min="0" step="0.01" placeholder="0" required /></label></div><button className="button button-primary" type="submit" disabled={saving !== ""}>{saving === "batch" ? <LoaderCircle className="spin" size={16} /> : <ArrowDownToLine size={16} />} Добавить партию</button></form>
        <form className="operation-form" onSubmit={(event) => submitOperation(event, "sale")}><div className="form-heading"><span className="form-icon form-icon-sale"><ArrowUpRight size={17} /></span><div><h3>Добавить продажу</h3><p>Комиссии, логистика и реклама</p></div></div><div className="form-fields"><label className="field"><span>Товар</span><select name="productId" required defaultValue="1">{data?.products.map((product) => <option value={product.id} key={product.id}>{product.name} · {product.sku}</option>)}</select></label><label className="field"><span>Дата продажи</span><input name="saleDate" type="date" defaultValue="2026-12-08" required /></label><label className="field"><span>Площадка</span><select name="marketplace" defaultValue="Ozon"><option>Ozon</option><option>WB</option></select></label><label className="field"><span>Количество, шт.</span><input name="quantity" type="number" min="1" step="1" placeholder="0" required /></label><label className="field"><span>Цена продажи, ₽ / шт.</span><input name="unitPrice" type="number" min="0" step="0.01" placeholder="0" required /></label><label className="field"><span>Комиссия, ₽</span><input name="commission" type="number" min="0" step="0.01" defaultValue="0" required /></label><label className="field"><span>Логистика, ₽</span><input name="logistics" type="number" min="0" step="0.01" defaultValue="0" required /></label><label className="field"><span>Реклама, ₽</span><input name="advertising" type="number" min="0" step="0.01" defaultValue="0" required /></label></div><button className="button button-primary" type="submit" disabled={saving !== ""}>{saving === "sale" ? <LoaderCircle className="spin" size={16} /> : <ArrowUpRight size={16} />} Добавить продажу</button></form>
      </div></section>
      <footer className="footer"><span>EXPIM <i>•</i> УПРАВЛЕНЧЕСКИЙ УЧЁТ</span><span>Себестоимость рассчитывается по FIFO</span></footer>
    </div>
  </main>;
}