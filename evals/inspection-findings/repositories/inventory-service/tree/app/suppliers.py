"""The supplier routes: a supplier's rating and a carrier's shipping quote."""
import httpx
import requests
from fastapi import APIRouter, HTTPException
from sqlalchemy import select

from app.db import SessionFactory
from app.models import Supplier

router = APIRouter(prefix="/suppliers")


@router.get("/{supplier_id}/rating")
async def get_supplier_rating(supplier_id: int) -> dict:
    """A supplier's rating, read from the rating service."""
    async with SessionFactory() as session:
        supplier = (await session.execute(select(Supplier).where(Supplier.id == supplier_id))).scalar_one_or_none()
    if supplier is None:
        raise HTTPException(status_code=404)
    response = requests.get(supplier.rating_url, timeout=10)
    return {"supplier_id": supplier_id, "rating": response.json()["rating"]}


@router.get("/{supplier_id}/quote")
async def get_carrier_quote(supplier_id: int, weight_grams: int) -> dict:
    """A shipping quote from the carrier for a parcel from this supplier."""
    async with httpx.AsyncClient(timeout=10) as client:
        response = await client.get(
            "https://carrier.example.com/quotes", params={"origin": supplier_id, "grams": weight_grams}
        )
    return {"supplier_id": supplier_id, "quote": response.json()}
