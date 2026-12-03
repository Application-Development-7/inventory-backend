# Inventory backend

## User data isolation migration

Back up `inventory_db`, ensure it contains at least one `admin` user, and stop
the backend before applying
[`database/migrations/20261021_user_data_isolation.sql`](database/migrations/20261021_user_data_isolation.sql).
The migration assigns existing categories and products to the first admin
(lowest user ID), makes category names and product SKUs unique per user, and
adds owner foreign keys. It copies the admin's categories to existing accounts;
new registrations receive a copy of the admin's current categories as their
starting set. The migration also adds four sample products to each account
that exists when it runs, without changing that account's existing products.
It is a one-time migration; do not run it again after it succeeds.

Start the backend with the updated code only after the migration completes.
Protected API requests must include the JWT as an `Authorization: Bearer <token>`
header. Product, category, stock history, dashboard, and forecast queries are
scoped to the user ID from that verified token. Stock movements remain linked
to their product owner; the transaction `user_id` column records the user who
performed the movement.

The authenticated `GET /api/forecast/trends` endpoint defaults to a 12-month
historical demand series and six monthly projections. Pass `?view=yearly` to
get up to five recent calendar years of historical demand and three annual
projections. The selected-product endpoint supports the same parameter, for
example `GET /api/forecast/product/1?view=yearly`. Yearly projections require
stock-out history in at least three of the five displayed years.
Download one product's forecast as CSV with
`GET /api/forecast/export?productId=1` (or add `&view=yearly`). The endpoint
returns an attachment containing historical and projected demand rows.

## Top products by month

After completing the user data isolation migration above, apply
[`database/migrations/20261024_top_products_by_month.sql`](database/migrations/20261024_top_products_by_month.sql)
to create `sp_get_top_products_by_month`. The authenticated
`GET /api/analytics/top-products?month=10` endpoint accepts a calendar month
from 1 to 12; when omitted, it uses the server's current month. Both the API
and the stored procedure use MySQL's 1-based month numbering.

## Stored procedure-backed models

The Node.js models call stored procedures for all database reads and writes,
including forecast queries. After applying the database schema and the
user-data, display-name, preferences, and audit-log migrations/scripts, run
[`database/stored_procedures.sql`](database/stored_procedures.sql) in MySQL
Workbench. Run it last because it replaces stored procedures from the earlier
scripts with definitions matching the current backend. The script targets
`inventory_db`; change its `USE` statement if your database has a different
name.

The `sp_get_all_products` procedure returns at most 50 products per request,
ordered by name. The products endpoint does not currently expose page or offset
parameters for fetching additional products.
