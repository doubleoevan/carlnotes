"""The FastAPI app and its report routes."""
from fastapi import FastAPI, HTTPException

from app.reports import build_order_summary, build_stock_report
from app.suppliers import router as supplier_router
from app.sync import refresh_all_warehouses, sync_supplier_catalogs

app = FastAPI()
app.include_router(supplier_router)


@app.get("/warehouses/{warehouse_id}/stock")
async def stock_report(warehouse_id: int) -> list[dict]:
    return await build_stock_report(warehouse_id)


@app.get("/orders/{order_id}")
async def order_summary(order_id: int) -> dict:
    summary = await build_order_summary(order_id)
    if summary is None:
        raise HTTPException(status_code=404)
    return summary


@app.post("/jobs/refresh")
async def refresh_job() -> dict:
    await refresh_all_warehouses()
    await sync_supplier_catalogs()
    return {"status": "done"}
