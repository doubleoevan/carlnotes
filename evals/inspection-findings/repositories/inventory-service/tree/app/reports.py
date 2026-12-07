"""The stock report of a warehouse and the summary of an order."""
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.db import SessionFactory
from app.models import Order, StockItem


async def build_stock_report(warehouse_id: int) -> list[dict]:
    """Each product in a warehouse with its quantity."""
    async with SessionFactory() as session:
        result = await session.execute(select(StockItem).where(StockItem.warehouse_id == warehouse_id))
        report = []
        for item in result.scalars():
            product = await item.awaitable_attrs.product
            report.append({"sku": product.sku, "name": product.name, "quantity": item.quantity})
        return report


async def build_order_summary(order_id: int) -> dict | None:
    """An order with its lines, read together."""
    async with SessionFactory() as session:
        result = await session.execute(
            select(Order).where(Order.id == order_id).options(selectinload(Order.lines))
        )
        order = result.scalar_one_or_none()
        if order is None:
            return None
        lines = [{"product_id": line.product_id, "quantity": line.quantity} for line in order.lines]
        return {"id": order.id, "warehouse_id": order.warehouse_id, "lines": lines}
