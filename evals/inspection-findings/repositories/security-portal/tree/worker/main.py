"""The link worker: claims queued preview and feed jobs from Postgres and runs them one at a time."""
import os
import time

import psycopg
from psycopg.types.json import Jsonb

from fetch_feed import fetch_feed
from fetch_preview import fetch_preview

HANDLERS = {"preview": fetch_preview, "feed": fetch_feed}
IDLE_SECONDS = 2


def claim_job(connection: psycopg.Connection) -> tuple | None:
    """Claim the oldest queued job of a kind this worker runs."""
    return connection.execute(
        """
        update jobs set status = 'running', started_at = now()
        where id = (
            select id from jobs where status = 'queued' and kind = any(%s)
            order by id limit 1 for update skip locked
        )
        returning id, kind, payload
        """,
        (list(HANDLERS),),
    ).fetchone()


def run() -> None:
    """Run jobs until the process stops, saving each result or failure on its row."""
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as connection:
        while True:
            job = claim_job(connection)
            if job is None:
                time.sleep(IDLE_SECONDS)
                continue
            job_id, kind, payload = job
            try:
                result = HANDLERS[kind](payload["url"])
                connection.execute(
                    "update jobs set status = 'done', result = %s where id = %s", (Jsonb(result), job_id)
                )
            except Exception as error:
                connection.execute(
                    "update jobs set status = 'failed', error = %s where id = %s", (type(error).__name__, job_id)
                )


if __name__ == "__main__":
    run()
