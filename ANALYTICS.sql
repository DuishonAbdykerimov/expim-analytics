WITH sale_metrics AS (
  SELECT
    p.id AS product_id,
    p.sku,
    p.name AS product_name,
    s.marketplace,
    s.id AS sale_id,
    s.quantity,
    s.quantity * s.unit_price AS revenue,
    s.cogs_fifo AS cogs_fifo,
    s.commission + s.logistics + s.advertising AS marketplace_expenses,
    s.quantity * s.unit_price - s.cogs_fifo
      - s.commission - s.logistics - s.advertising AS net_profit
  FROM sales AS s
  JOIN products AS p ON p.id = s.product_id
),
product_marketplace AS (
  SELECT
    product_id,
    sku,
    product_name,
    marketplace,
    COUNT(sale_id) AS order_count,
    SUM(quantity) AS units_sold,
    SUM(revenue) AS revenue,
    SUM(cogs_fifo) AS cogs_fifo,
    SUM(marketplace_expenses) AS marketplace_expenses,
    SUM(net_profit) AS net_profit
  FROM sale_metrics
  GROUP BY product_id, sku, product_name, marketplace
),
product_rollup AS (
  SELECT
    *,
    SUM(net_profit) OVER (PARTITION BY product_id) AS sku_profit,
    SUM(net_profit) OVER () AS all_profit
  FROM product_marketplace
)
SELECT
  sku,
  product_name,
  marketplace,
  order_count,
  units_sold,
  revenue,
  cogs_fifo,
  marketplace_expenses,
  net_profit,
  ROUND(100.0 * net_profit / NULLIF(revenue, 0), 2) AS margin_percent,
  ROUND(
    100.0 * sku_profit / NULLIF(all_profit, 0),
    2
  ) AS profit_share_percent,
  SUM(revenue) OVER (
    ORDER BY revenue DESC, sku, marketplace
    ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
  ) AS cumulative_revenue
FROM product_rollup
ORDER BY revenue DESC, sku, marketplace;