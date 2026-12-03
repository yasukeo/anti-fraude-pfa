"""Imports, analyses, modèles et détection à la demande."""

from __future__ import annotations

import re
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.models import AnalysisRun, ImportJob, TrainingJob, User
from app.security import require
from app.services import jobs
from app.services.audit import log_action
from app.services.data.schema import TX_TYPES
from app.services.ml.registry import get_registry
from app.services.scoring.realtime import score_transaction

router = APIRouter(tags=["Données, analyses et modèles"])
MAX_UPLOAD_BYTES = 1024 * 1024 * 1024  # 1 Go


def _ip(request: Request) -> str | None:
    return request.client.host if request.client else None


def import_dict(j: ImportJob) -> dict:
    return {
        "id": j.id, "filename": j.filename, "status": j.status,
        "created_at": j.created_at.isoformat(timespec="seconds"),
        "finished_at": j.finished_at.isoformat(timespec="seconds") if j.finished_at else None,
        "rows_total": j.rows_total, "rows_imported": j.rows_imported,
        "rows_rejected": j.rows_rejected, "quality_report": j.quality_report, "error": j.error,
    }


def run_dict(r: AnalysisRun) -> dict:
    return {
        "id": r.id, "status": r.status,
        "started_at": r.started_at.isoformat(timespec="seconds"),
        "finished_at": r.finished_at.isoformat(timespec="seconds") if r.finished_at else None,
        "model_version": r.model_version, "as_of_step": r.as_of_step,
        "params": r.params, "stats": r.stats,
        "error": (r.error or "").splitlines()[0] if r.error else None,
    }


# ----------------------------------------------------------------------- imports
@router.post("/imports", status_code=202)
async def upload(request: Request, background: BackgroundTasks, file: UploadFile = File(...),
                 analyze_after: bool = Form(True), db: Session = Depends(get_db),
                 user: User = Depends(require("data:import"))):
    name = file.filename or "fichier.csv"
    if not name.lower().endswith(".csv"):
        log_action(db, user, "import_rejected", details={"filename": name, "reason": "extension"},
                   success=False, ip=_ip(request))
        raise HTTPException(415, "Seuls les fichiers CSV sont acceptés.")
    safe = re.sub(r"[^A-Za-z0-9_.-]", "_", name)[-100:]
    dest = get_settings().uploads_dir / f"{uuid.uuid4().hex[:8]}_{safe}"
    size = 0
    with dest.open("wb") as fh:
        while chunk := await file.read(1024 * 1024):
            size += len(chunk)
            if size > MAX_UPLOAD_BYTES:
                fh.close()
                dest.unlink(missing_ok=True)
                raise HTTPException(413, "Fichier trop volumineux (1 Go maximum).")
            fh.write(chunk)
    job = ImportJob(filename=name, stored_path=str(dest), created_by_id=user.id)
    db.add(job)
    db.commit()
    log_action(db, user, "import_started", "import", job.id, {"filename": name, "bytes": size},
               ip=_ip(request))
    background.add_task(jobs.import_job, job.id, analyze_after, user.id)
    return import_dict(job)


@router.get("/imports")
def list_imports(db: Session = Depends(get_db), _: User = Depends(require("data:import"))):
    return [import_dict(j) for j in db.scalars(select(ImportJob).order_by(ImportJob.id.desc()).limit(100))]


@router.get("/imports/{job_id}")
def get_import(job_id: int, db: Session = Depends(get_db), _: User = Depends(require("data:import"))):
    j = db.get(ImportJob, job_id)
    if j is None:
        raise HTTPException(404, "Import introuvable.")
    return import_dict(j)


# ---------------------------------------------------------------------- analyses
class AnalysisIn(BaseModel):
    as_of_step: int | None = Field(None, ge=0)
    notify: bool = True


@router.post("/analysis/runs", status_code=202)
def start_analysis(body: AnalysisIn, request: Request, background: BackgroundTasks,
                   db: Session = Depends(get_db), user: User = Depends(require("analysis:run"))):
    if jobs.busy():
        raise HTTPException(409, "Un traitement est déjà en cours. Réessayez dans un instant.")
    run = AnalysisRun(triggered_by_id=user.id, params=body.model_dump())
    db.add(run)
    db.commit()
    log_action(db, user, "analysis_started", "analysis_run", run.id, body.model_dump(), ip=_ip(request))
    background.add_task(jobs.analysis_job, run.id, body.as_of_step, body.notify)
    return run_dict(run)


@router.get("/analysis/runs")
def list_runs(db: Session = Depends(get_db), _: User = Depends(require("dashboard:read"))):
    return [run_dict(r) for r in db.scalars(select(AnalysisRun).order_by(AnalysisRun.id.desc()).limit(50))]


@router.get("/analysis/runs/{run_id}")
def get_run(run_id: int, db: Session = Depends(get_db), _: User = Depends(require("dashboard:read"))):
    r = db.get(AnalysisRun, run_id)
    if r is None:
        raise HTTPException(404, "Analyse introuvable.")
    return run_dict(r)


# ----------------------------------------------------------------------- modèles
@router.get("/models")
def list_models(_: User = Depends(require("dashboard:read"))):
    reg = get_registry()
    return {"active": reg.active_version(), "versions": reg.versions()}


@router.get("/models/{version}")
def model_report(version: str, _: User = Depends(require("dashboard:read"))):
    rep = get_registry().report(version)
    if rep is None:
        raise HTTPException(404, "Version de modèle introuvable.")
    return rep


@router.post("/models/{version}/activate")
def activate_model(version: str, request: Request, db: Session = Depends(get_db),
                   user: User = Depends(require("models:manage"))):
    try:
        get_registry().set_active(version)
    except ValueError as exc:
        raise HTTPException(404, str(exc))
    log_action(db, user, "model_activated", "model", version, ip=_ip(request))
    return {"active": version}


class TrainIn(BaseModel):
    activate: bool = False


@router.post("/models/train", status_code=202)
def train(body: TrainIn, request: Request, background: BackgroundTasks, db: Session = Depends(get_db),
          user: User = Depends(require("models:manage"))):
    if jobs.busy():
        raise HTTPException(409, "Un traitement est déjà en cours. Réessayez dans un instant.")
    from datetime import datetime

    job = TrainingJob(triggered_by_id=user.id, version=datetime.now().strftime("v%Y%m%d-%H%M%S"))
    db.add(job)
    db.commit()
    log_action(db, user, "training_started", "model", job.version, body.model_dump(), ip=_ip(request))
    background.add_task(jobs.training_job, job.id, body.activate)
    return {"id": job.id, "version": job.version, "status": job.status}


@router.get("/models-training")
def training_jobs(db: Session = Depends(get_db), _: User = Depends(require("models:manage"))):
    return [{"id": j.id, "status": j.status, "version": j.version, "error": j.error,
             "started_at": j.started_at.isoformat(timespec="seconds"),
             "finished_at": j.finished_at.isoformat(timespec="seconds") if j.finished_at else None}
            for j in db.scalars(select(TrainingJob).order_by(TrainingJob.id.desc()).limit(20))]


# ------------------------------------------------------ détection à la demande
class ScoreIn(BaseModel):
    type: str
    amount: float = Field(gt=0)
    origin: str = Field(min_length=2, max_length=40)
    dest: str = Field(min_length=2, max_length=40)
    oldbalance_org: float | None = Field(None, ge=0)
    oldbalance_dest: float | None = Field(None, ge=0)
    step: int | None = Field(None, ge=0)
    persist: bool = False


@router.post("/detection/score")
def score(body: ScoreIn, request: Request, db: Session = Depends(get_db),
          user: User = Depends(require("detection:run"))):
    t = body.type.strip().upper()
    if t not in TX_TYPES:
        raise HTTPException(422, f"Type inconnu (valeurs : {', '.join(TX_TYPES)})")
    if body.origin.strip() == body.dest.strip():
        raise HTTPException(422, "L'émetteur et le bénéficiaire doivent être différents.")
    if body.persist and jobs.busy():
        raise HTTPException(409, "Un traitement est en cours. Réessayez dans un instant.")
    payload = body.model_dump() | {"type": t}
    result = score_transaction(db, payload, persist=body.persist)
    log_action(db, user, "transaction_scored", "transaction", result.get("tx_ref"),
               {"persist": body.persist, "risk_score": result["risk_score"],
                "alert": result.get("alert_ref")}, ip=_ip(request))
    return result
