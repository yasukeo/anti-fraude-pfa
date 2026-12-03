"""API de l'assistant conversationnel (conversations conservées en base)."""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.models import ChatMessage, Conversation, User
from app.security import require
from app.services.assistant.agent import AssistantService, history_from_messages
from app.services.audit import log_action

router = APIRouter(tags=["Assistant conversationnel"])
_service: AssistantService | None = None


def get_assistant() -> AssistantService:
    global _service
    if _service is None:
        _service = AssistantService()
    return _service


def set_assistant(service: AssistantService | None) -> None:
    """Injection (tests) d'un service d'assistant particulier."""
    global _service
    _service = service


class MessageIn(BaseModel):
    content: str = Field(min_length=1, max_length=4000)
    context: dict | None = None  # ex. {"alert_ref": "ALT-000012"} depuis l'interface


def message_dict(m: ChatMessage) -> dict:
    return {"id": m.id, "role": m.role, "content": m.content, "tool_trace": m.tool_trace or [],
            "references": m.references or [], "mode": m.mode,
            "created_at": m.created_at.isoformat(timespec="seconds")}


def _own(db: Session, conv_id: int, user: User) -> Conversation:
    c = db.get(Conversation, conv_id)
    if c is None or c.user_id != user.id:  # chaque analyste ne voit que ses conversations
        raise HTTPException(404, "Conversation introuvable.")
    return c


@router.get("/assistant/status")
def status(_: User = Depends(require("assistant:use"))):
    s = get_settings()
    svc = get_assistant()
    return {"mode": "claude" if svc.online else "offline", "model": s.assistant_model if svc.online else None,
            "effort": s.assistant_effort if svc.online else None}


@router.get("/assistant/conversations")
def conversations(db: Session = Depends(get_db), user: User = Depends(require("assistant:use"))):
    rows = db.scalars(select(Conversation).where(Conversation.user_id == user.id)
                      .order_by(Conversation.updated_at.desc()).limit(100))
    return [{"id": c.id, "title": c.title, "updated_at": c.updated_at.isoformat(timespec="seconds")}
            for c in rows]


@router.post("/assistant/conversations", status_code=201)
def new_conversation(db: Session = Depends(get_db), user: User = Depends(require("assistant:use"))):
    c = Conversation(user_id=user.id, title="Nouvelle conversation")
    db.add(c)
    db.commit()
    return {"id": c.id, "title": c.title, "updated_at": c.updated_at.isoformat(timespec="seconds")}


@router.get("/assistant/conversations/{conv_id}")
def get_conversation(conv_id: int, db: Session = Depends(get_db),
                     user: User = Depends(require("assistant:use"))):
    c = _own(db, conv_id, user)
    return {"id": c.id, "title": c.title, "messages": [message_dict(m) for m in c.messages]}


@router.delete("/assistant/conversations/{conv_id}", status_code=204)
def delete_conversation(conv_id: int, db: Session = Depends(get_db),
                        user: User = Depends(require("assistant:use"))):
    c = _own(db, conv_id, user)
    db.delete(c)
    db.commit()


@router.post("/assistant/conversations/{conv_id}/messages")
def send(conv_id: int, body: MessageIn, request: Request, db: Session = Depends(get_db),
         user: User = Depends(require("assistant:use"))):
    c = _own(db, conv_id, user)
    question = body.content.strip()
    context = {str(k): str(v) for k, v in (body.context or {}).items() if v}
    history = history_from_messages(list(c.messages))
    db.add(ChatMessage(conversation_id=c.id, role="user", content=body.content.strip()))
    if c.title == "Nouvelle conversation":
        c.title = body.content.strip()[:80]
    db.commit()
    result = get_assistant().reply(db, user, history, question, context or None)
    msg = ChatMessage(conversation_id=c.id, role="assistant", content=result["text"],
                      api_messages=result["api_messages"], tool_trace=result["trace"],
                      references=result["references"], mode=result["mode"])
    db.add(msg)
    c.updated_at = datetime.now()
    db.commit()
    log_action(db, user, "assistant_query", "conversation", c.id,
               {"mode": result["mode"], "tools": [t["tool"] for t in result["trace"]],
                "usage": result.get("usage")},
               ip=request.client.host if request.client else None)
    return message_dict(msg)
