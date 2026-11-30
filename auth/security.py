# Shim for top-level auth.security module
# Re-export functions from the backend implementation

from backend.auth.security import init_db, register_user, authenticate_user, get_user_by_id

__all__ = ["init_db", "register_user", "authenticate_user", "get_user_by_id"]
