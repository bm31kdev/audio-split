from typing import Literal

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from ...services import diagnostics
from ...errors import ErrorCode, StudioError
from ...api.middleware.security import APPLICATION_TOKEN

router = APIRouter(prefix="/api/diagnostics")


def require_local_request(request: Request) -> None:
    host = request.headers.get("host", "").lower()
    origin = request.headers.get("origin", "").lower()
    session_token = request.headers.get("x-audiosplit-session")

    origin_ok = (
        request.client is not None
        and request.client.host in {"127.0.0.1", "::1"}
        and request.url.hostname in {"127.0.0.1", "localhost"}
        and request.headers.get("x-audiosplit-diagnostics") == "1"
        and (not origin or origin == f"http://{host}")
        and request.headers.get("sec-fetch-site") in {None, "same-origin"}
    )
    token_ok = session_token == APPLICATION_TOKEN

    if not (origin_ok or token_ok):
        raise StudioError(ErrorCode.FORBIDDEN)


@router.get("")
def read_diagnostics(request: Request, redact: bool = True):
    require_local_request(request)
    return JSONResponse({"text": diagnostics.journal.recent(redact=redact)}, headers={"Cache-Control": "no-store"})


class BrowserFailure(BaseModel):
    operation: Literal["analysis", "export", "playback", "project", "refinement", "separation", "spatial", "startup", "transform", "interface"]
    code: ErrorCode
    detail: str = Field(min_length=1, max_length=12_000)


@router.post("/browser", status_code=204)
def record_browser_failure(request: Request, failure: BrowserFailure):
    require_local_request(request)
    if diagnostics.journal.record(failure.code.value, f"browser {failure.operation}", failure.detail) is None:
        raise StudioError(ErrorCode.DISK, technical="The local diagnostic log could not be written.")
    return Response(status_code=204)
