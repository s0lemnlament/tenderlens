from pathlib import Path
from typing import Annotated, Literal
from uuid import UUID

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ValidationError

from .documents import MAX_FILE_BYTES, read_document
from .extraction import ExtractionError
from .models import CompanyProfile, Report
from .reporting import findings_csv
from .service import analyze
from .storage import StorageError, load_report, save_report


ROOT = Path(__file__).resolve().parent.parent
MAX_FILES = 5
MAX_PROFILE_BYTES = 100_000
app = FastAPI(title="TenderLens", version="0.1.0")


class AnalysisResponse(BaseModel):
    report_id: UUID | None
    report: Report


def _profile(data: bytes) -> CompanyProfile:
    try:
        return CompanyProfile.model_validate_json(data)
    except ValidationError as exc:
        raise HTTPException(422, "Invalid company profile JSON; see demo/profile.json for the expected fields.") from exc


def _analyze(pages, profile, mode) -> AnalysisResponse:
    try:
        report = analyze(pages, profile, mode)
        return AnalysisResponse(report_id=save_report(report), report=report)
    except ExtractionError as exc:
        raise HTTPException(502, str(exc)) from exc
    except StorageError as exc:
        raise HTTPException(503, str(exc)) from exc


@app.get("/", include_in_schema=False)
def index():
    return FileResponse(ROOT / "tenderlens" / "index.html")


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/api/demo", response_model=AnalysisResponse)
def demo():
    profile = _profile((ROOT / "demo" / "profile.json").read_bytes())
    pages = read_document("tender.txt", (ROOT / "demo" / "tender.txt").read_bytes())
    return _analyze(pages, profile, "demo")


@app.get("/api/profile-template", include_in_schema=False)
def profile_template():
    return FileResponse(ROOT / "demo" / "profile.json", filename="profile.json", media_type="application/json")


@app.get("/api/tender-example", include_in_schema=False)
def tender_example():
    return FileResponse(ROOT / "demo" / "tender.txt", filename="tender.txt", media_type="text/plain")


@app.post("/api/analyze", response_model=AnalysisResponse)
async def analyze_upload(
    documents: Annotated[list[UploadFile], File(description="Tender PDF, DOCX or text files")],
    profile: Annotated[UploadFile, File(description="Company profile JSON")],
    mode: Annotated[Literal["llm", "demo"], Form()] = "llm",
):
    if not 1 <= len(documents) <= MAX_FILES:
        raise HTTPException(422, "Upload 1–5 tender files.")
    profile_data = await profile.read(MAX_PROFILE_BYTES + 1)
    if len(profile_data) > MAX_PROFILE_BYTES:
        raise HTTPException(413, "Profile exceeds 100 KB.")
    company = _profile(profile_data)
    pages = []
    filenames = set()
    for document in documents:
        filename = Path((document.filename or "unknown").replace("\\", "/")).name
        if filename in filenames:
            raise HTTPException(422, "Tender filenames must be unique for source citations.")
        filenames.add(filename)
        data = await document.read(MAX_FILE_BYTES + 1)
        if len(data) > MAX_FILE_BYTES:
            raise HTTPException(413, "Tender file exceeds 10 MiB.")
        try:
            pages.extend(await run_in_threadpool(read_document, filename, data))
        except ValueError as exc:
            raise HTTPException(422, f"{filename}: {exc}") from exc
    return await run_in_threadpool(_analyze, pages, company, mode)


@app.get("/api/reports/{report_id}", response_model=Report)
def retrieve_report(report_id: UUID):
    try:
        report = load_report(report_id)
    except StorageError as exc:
        raise HTTPException(503, str(exc)) from exc
    if not report:
        raise HTTPException(404, "Report not found.")
    return report


@app.get("/api/reports/{report_id}/findings.csv", response_class=Response)
def export_findings(report_id: UUID):
    report = retrieve_report(report_id)
    return Response(
        findings_csv(report),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="tender-{report_id}.csv"'},
    )
