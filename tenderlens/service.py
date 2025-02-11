from .assessment import assess
from .documents import Page
from .extraction import extract_demo, extract_llm
from .models import CompanyProfile, Report


def analyze(pages: list[Page], profile: CompanyProfile, mode: str) -> Report:
    if mode == "demo":
        requirements, warnings = extract_demo(pages)
    elif mode == "llm":
        requirements, warnings = extract_llm(pages)
    else:
        raise ValueError("unknown extraction mode")
    if not requirements:
        warnings.append("No eligibility criteria were extracted; manual review is required.")
    return assess(requirements, profile, mode, warnings)
