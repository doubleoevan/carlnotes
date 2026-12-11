"""Supplier product feeds, read only from the suppliers' own hosts."""
from urllib.parse import urlsplit

import requests

ALLOWED_FEED_HOSTS = frozenset({"feeds.northwind-supply.com", "catalog.contoso-parts.com"})


def fetch_feed(url: str) -> dict:
    """Fetch a supplier's JSON product feed over https from an allowed host, without following redirects."""
    parts = urlsplit(url)
    if parts.scheme != "https" or parts.hostname not in ALLOWED_FEED_HOSTS or parts.port not in (None, 443):
        raise ValueError(f"the feed host is not allowed: {parts.hostname}")
    response = requests.get(url, timeout=10, allow_redirects=False)
    response.raise_for_status()
    products = response.json().get("products", [])
    return {"url": url, "product_count": len(products)}
