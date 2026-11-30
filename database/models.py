# Shim for top-level database.models module

from backend.database.models import get_db_connection

__all__ = ["get_db_connection"]
