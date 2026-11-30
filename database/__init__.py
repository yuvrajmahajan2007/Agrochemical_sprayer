# Top-level database package shim

from .models import get_db_connection

__all__ = ["get_db_connection"]
