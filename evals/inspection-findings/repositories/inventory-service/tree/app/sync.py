"""The nightly refresh of every warehouse, and the supplier catalog sync."""
import asyncio

import httpx
from sqlalchemy import select

from app.db import SessionFactory
from app.models import Supplier, Warehouse

# the most supplier catalogs read at once
CATALOG_CONCURRENCY = 8


async def refresh_warehouse(warehouse_id: int) -> None:
    """Recount one warehouse's stock from its scanner feed."""
    async with httpx.AsyncClient(timeout=30) as client:
        await client.post(f"https://scanners.internal/warehouses/{warehouse_id}/recount")


async def refresh_all_warehouses() -> None:
    """Recount the stock of every warehouse."""
    async with SessionFactory() as session:
        warehouse_ids = (await session.execute(select(Warehouse.id))).scalars().all()
    await asyncio.gather(*(refresh_warehouse(warehouse_id) for warehouse_id in warehouse_ids))


async def sync_supplier_catalogs() -> int:
    """Count the catalog items read during this refresh."""
    semaphore = asyncio.Semaphore(CATALOG_CONCURRENCY)

    async def read_catalog(client: httpx.AsyncClient, supplier: Supplier) -> int:
        async with semaphore:
            response = await client.get(supplier.catalog_url)
            return len(response.json())

    # Keep one page of suppliers and release each catalog after counting it.
    item_count = 0
    last_id = None
    async with httpx.AsyncClient(timeout=30) as client:
        while True:
            query = select(Supplier).order_by(Supplier.id).limit(32)
            if last_id is not None:
                query = query.where(Supplier.id > last_id)
            async with SessionFactory() as session:
                suppliers = (await session.execute(query)).scalars().all()
            if not suppliers:
                return item_count
            counts = await asyncio.gather(*(read_catalog(client, supplier) for supplier in suppliers))
            item_count += sum(counts)
            last_id = suppliers[-1].id
