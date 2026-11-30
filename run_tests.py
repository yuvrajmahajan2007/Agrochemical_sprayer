# run_tests.py
"""Utility script to run the project's pytest suite with proper PYTHONPATH.
Ensures the project root directory is inserted at the front of sys.path before
pytest is invoked, guaranteeing that imports like `import app` or `import backend`
resolve correctly during test collection.
"""
import pathlib, sys

# Resolve the directory containing this script (project root)
project_root = pathlib.Path(__file__).resolve().parent
if str(project_root) not in sys.path:
    sys.path.insert(0, str(project_root))

# Run pytest
import pytest

if __name__ == "__main__":
    sys.exit(pytest.main(["-q"]))
