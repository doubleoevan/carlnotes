# inventory-service

Stock levels across warehouses, the stock and order reports, the nightly warehouse refresh, and supplier ratings. It
runs on FastAPI over SQLAlchemy's async ORM and Postgres.

```bash
uv sync
DATABASE_URL=postgresql+asyncpg://localhost/inventory uv run uvicorn app.main:app
```
