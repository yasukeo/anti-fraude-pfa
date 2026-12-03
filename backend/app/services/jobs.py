"""Exécution des traitements longs en arrière-plan (import, analyse, entraînement).

Chaque tâche ouvre sa propre session de base de données. Un verrou empêche deux
traitements d'écriture concurrents (SQLite n'accepte qu'un écrivain à la fois).
"""

from __future__ import annotations

import logging
import threading
from datetime import datetime

from app.config import get_settings
from app.database import SessionLocal
from app.models import AnalysisRun, ImportJob, TrainingJob
from app.services.data.importer import run_import
from app.services.ml.registry import get_registry
from app.services.ml.training import train_and_compare
from app.services.pipeline import load_transactions, run_analysis

log = logging.getLogger("fraud.jobs")
WRITE_LOCK = threading.Lock()


def busy() -> bool:
    return WRITE_LOCK.locked()


def import_job(job_id: int, analyze_after: bool = False, user_id: int | None = None) -> None:
    with WRITE_LOCK:
        with SessionLocal() as db:
            job = db.get(ImportJob, job_id)
            if job is None:
                return
            run_import(db, job)
            ok = job.status == "completed" and job.rows_imported > 0
            log.info("Import %s : %s (%s lignes)", job_id, job.status, job.rows_imported)
            if ok and analyze_after:
                run = AnalysisRun(triggered_by_id=user_id, params={"trigger": f"import:{job_id}"})
                db.add(run)
                db.commit()
                run_analysis(db, run)


def analysis_job(run_id: int, as_of_step: int | None, notify: bool) -> None:
    with WRITE_LOCK:
        with SessionLocal() as db:
            run = db.get(AnalysisRun, run_id)
            if run is not None:
                run_analysis(db, run, as_of_step=as_of_step, notify=notify)
                log.info("Analyse %s : %s", run_id, run.status)


def training_job(job_id: int, activate: bool) -> None:
    with WRITE_LOCK:
        with SessionLocal() as db:
            job = db.get(TrainingJob, job_id)
            if job is None:
                return
            try:
                tx = load_transactions(db)
                report = train_and_compare(tx, get_settings().models_dir, version=job.version,
                                           log=lambda *a: log.info(*a))
                job.version = report["version"]
                if activate:
                    get_registry().set_active(report["version"])
                job.status = "completed"
            except Exception as exc:
                job.status = "failed"
                job.error = str(exc)
            job.finished_at = datetime.now()
            db.commit()
