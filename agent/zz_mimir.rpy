# Mimir Agent loader. Copy this file and mimir_agent.py into the game's `game/` directory.
# The agent lives in a plain Python module (not the store) so none of its state
# is ever pickled into saves or touched by rollback.

init 999 python:
    __import__("mimir_agent").start()
