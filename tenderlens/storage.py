import os
from uuid import UUID, uuid4

import psycopg
from psycopg.types.json import Jsonb

from .models import Report


class StorageError(Exception):
    """The configured report database is unavailable."""


def save_report(report: Report) -> UUID | None:
    database_url = os.getenv("DATABASE_URL")
    if not database_url:
        return None
    report_id = uuid4()
    try:
        with psycopg.connect(database_url, connect_timeout=5) as connection:
            connection.execute("""
                CREATE TABLE IF NOT EXISTS tender_reports (
                    id uuid PRIMARY KEY,
                    created_at timestamptz NOT NULL DEFAULT now(),
                    report jsonb NOT NULL
                )
            """)
            connection.execute("INSERT INTO tender_reports (id, report) VALUES (%s, %s)",
                               (report_id, Jsonb(report.model_dump(mode="json"))))
    except psycopg.Error as exc:
        raise StorageError("could not save the report to the configured database") from exc
    return report_id


def load_report(report_id: UUID) -> Report | None:
    database_url = os.getenv("DATABASE_URL")
    if not database_url:
        return None
    try:
        with psycopg.connect(database_url, connect_timeout=5) as connection:
            result = connection.execute("SELECT report FROM tender_reports WHERE id = %s", (report_id,)).fetchone()
    except psycopg.errors.UndefinedTable:
        return None
    except psycopg.Error as exc:
        raise StorageError("could not read from the configured database") from exc
    return Report.model_validate(result[0]) if result else None
