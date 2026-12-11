"""Link previews: the title of a page a customer linked in an order note."""
import requests

MAX_PAGE_CHARACTERS = 100_000


def fetch_preview(url: str) -> dict:
    """Fetch a linked page and return its status and title."""
    response = requests.get(url, timeout=5)
    page = response.text[:MAX_PAGE_CHARACTERS]
    return {"url": url, "status": response.status_code, "title": read_title(page)}


def read_title(page: str) -> str | None:
    """The text of the page's title element, if it has one."""
    lowered_page = page.lower()
    start = lowered_page.find("<title>")
    end = lowered_page.find("</title>", start)
    if start == -1 or end == -1:
        return None
    return page[start + len("<title>") : end].strip()[:200]
