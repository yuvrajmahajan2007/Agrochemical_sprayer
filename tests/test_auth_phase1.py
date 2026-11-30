"""Automated Test Suite for Phase 1: Workspace Decoupling and Authentication Rebuild."""

import unittest
import json
from app import app
from auth.security import init_db
from database.models import get_db_connection


class TestPhase1AuthAndSecurity(unittest.TestCase):
    def setUp(self):
        """Sets up test client and resets test user."""
        self.app = app
        self.app.config["TESTING"] = True
        self.client = self.app.test_client()

        # Re-initialize DB
        init_db()

        # Clear test records
        conn = get_db_connection()
        conn.execute("DELETE FROM users WHERE username LIKE 'test_%'")
        conn.execute("DELETE FROM scan_history")
        conn.commit()
        conn.close()

    def test_public_healthcheck(self):
        """GET /api/health should be publicly accessible without authentication."""
        res = self.client.get("/api/health")
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertEqual(data["status"], "healthy")
        self.assertEqual(data["framework"], "Flask")

    def test_register_validation_and_success(self):
        """POST /api/auth/register input validation & 201 creation."""
        # Test missing fields (400)
        res_empty = self.client.post("/api/auth/register", json={})
        self.assertEqual(res_empty.status_code, 400)

        # Test short password (400)
        res_short = self.client.post(
            "/api/auth/register",
            json={"username": "test_short", "password": "123"}
        )
        self.assertEqual(res_short.status_code, 400)
        self.assertIn("at least 6 characters", res_short.get_json()["error"])

        # Test successful registration (201)
        res_ok = self.client.post(
            "/api/auth/register",
            json={
                "username": "test_operator",
                "full_name": "Test Operator",
                "password": "secure_password_123"
            }
        )
        self.assertEqual(res_ok.status_code, 201)
        data = res_ok.get_json()
        self.assertEqual(data["user"]["username"], "test_operator")
        self.assertEqual(data["user"]["full_name"], "Test Operator")
        self.assertNotIn("password_hash", data["user"])

        # Test duplicate username (409 Conflict)
        res_dup = self.client.post(
            "/api/auth/register",
            json={
                "username": "test_operator",
                "password": "another_password"
            }
        )
        self.assertEqual(res_dup.status_code, 409)

    def test_login_and_server_side_session(self):
        """POST /api/auth/login credentials verification, session cookie, and GET /me."""
        # Register user first
        self.client.post(
            "/api/auth/register",
            json={
                "username": "test_farmer",
                "full_name": "Farmer John",
                "password": "valid_password_456"
            }
        )

        # Login with invalid password (401)
        res_bad = self.client.post(
            "/api/auth/login",
            json={"username": "test_farmer", "password": "wrong_password"}
        )
        self.assertEqual(res_bad.status_code, 401)

        # Login with valid password (200)
        res_login = self.client.post(
            "/api/auth/login",
            json={"username": "test_farmer", "password": "valid_password_456"}
        )
        self.assertEqual(res_login.status_code, 200)
        self.assertEqual(res_login.get_json()["user"]["username"], "test_farmer")

        # GET /api/auth/me should succeed with active session
        res_me = self.client.get("/api/auth/me")
        self.assertEqual(res_me.status_code, 200)
        self.assertEqual(res_me.get_json()["user"]["username"], "test_farmer")

    def test_protected_dashboard_endpoint(self):
        """GET /api/protected/dashboard-data should be 401 without auth, 200 with auth."""
        # Unauthenticated request
        res_unauth = self.client.get("/api/protected/dashboard-data")
        self.assertEqual(res_unauth.status_code, 401)
        self.assertIn("Authentication required", res_unauth.get_json()["error"])

        # Register and login
        self.client.post(
            "/api/auth/register",
            json={"username": "test_auth_user", "password": "secret_password"}
        )
        self.client.post(
            "/api/auth/login",
            json={"username": "test_auth_user", "password": "secret_password"}
        )

        # Authenticated request should succeed
        res_auth = self.client.get("/api/protected/dashboard-data")
        self.assertEqual(res_auth.status_code, 200)
        data = res_auth.get_json()
        self.assertEqual(data["status"], "success")
        self.assertEqual(data["username"], "test_auth_user")
        self.assertIn("metrics", data)

    def test_logout_clears_session(self):
        """POST /api/auth/logout clears session; subsequent GET /me returns 401."""
        self.client.post(
            "/api/auth/register",
            json={"username": "test_logout_user", "password": "secret_password"}
        )
        self.client.post(
            "/api/auth/login",
            json={"username": "test_logout_user", "password": "secret_password"}
        )

        # Logout
        res_logout = self.client.post("/api/auth/logout")
        self.assertEqual(res_logout.status_code, 200)

        # GET /me must now be 401
        res_me = self.client.get("/api/auth/me")
        self.assertEqual(res_me.status_code, 401)


if __name__ == "__main__":
    unittest.main()
