"""Standalone Background Worker Process for AEGIS-NTRO.

Consumes background jobs using PostgreSQL 16 FOR UPDATE SKIP LOCKED.
Handles:
- Network config parsing & vendor normalization
- Immutable blockchain ledger block mining & hashing
- Compliance audit re-indexing & vector generation
"""

import asyncio
import signal
import sys
from backend.core.logging import logger
from backend.services.queue_service import queue_service


async def handle_audit_job(payload: dict, session):
    logger.info("Executing audit job processing in dedicated worker", payload=payload)
    # Import inside handler to avoid heavy circular imports
    from backend.services.audit_service import audit_service
    audit_id = payload.get("audit_id")
    if audit_id:
        await audit_service.execute_audit_job(session, audit_id)


async def main():
    logger.info("Initializing AEGIS-NTRO Dedicated Queue Worker")
    
    # Register handlers
    queue_service.register_handler("audit", handle_audit_job)
    
    # Start loop
    queue_service.start_worker()
    
    stop_event = asyncio.Event()

    def _signal_handler():
        logger.info("Shutdown signal received for worker")
        queue_service.stop_worker()
        stop_event.set()

    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, _signal_handler)
        except NotImplementedError:
            # Windows compatibility
            pass

    try:
        await stop_event.wait()
    except (asyncio.CancelledError, KeyboardInterrupt):
        pass
    finally:
        queue_service.stop_worker()
        logger.info("AEGIS-NTRO Worker gracefully terminated")


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        sys.exit(0)
