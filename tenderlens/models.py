from decimal import Decimal
from enum import StrEnum
from typing import Literal
import unicodedata

from pydantic import BaseModel, ConfigDict, Field, model_validator


def has_evidence_key(value: str) -> bool:
    return any(character.isalnum() for character in unicodedata.normalize("NFKC", value))


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Source(StrictModel):
    filename: str = Field(min_length=1)
    page: int = Field(ge=1)
    quote: str = Field(min_length=1)


class Requirement(StrictModel):
    description: str = Field(min_length=1)
    mandatory: bool
    kind: Literal["document", "certification", "capability", "minimum", "manual"]
    key: str | None
    minimum: Decimal | None
    source: Source

    @model_validator(mode="after")
    def validate_condition(self):
        if self.kind == "manual":
            if self.key is not None or self.minimum is not None:
                raise ValueError("manual requirements cannot have a key or minimum")
        elif not self.key or not has_evidence_key(self.key):
            raise ValueError("structured conditions need a key")
        if self.kind == "minimum":
            if self.minimum is None or not self.minimum.is_finite() or self.minimum < 0:
                raise ValueError("minimum must be a non-negative finite number")
        elif self.minimum is not None:
            raise ValueError("minimum is only allowed for a numeric condition")
        return self


class Extraction(StrictModel):
    requirements: list[Requirement]


class CompanyProfile(StrictModel):
    name: str = Field(min_length=1)
    documents: list[str] = Field(default_factory=list)
    certifications: list[str] = Field(default_factory=list)
    capabilities: list[str] = Field(default_factory=list)
    metrics: dict[str, Decimal] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_values(self):
        if any(not value.is_finite() or value < 0 for value in self.metrics.values()):
            raise ValueError("profile metrics must be non-negative finite numbers")
        for values in (self.documents, self.certifications, self.capabilities, self.metrics):
            if any(not has_evidence_key(value) for value in values):
                raise ValueError("profile evidence must contain an identifying character")
        return self


class Status(StrEnum):
    PASS = "pass"
    FAIL = "fail"
    MISSING = "missing"
    REVIEW = "review"


class Finding(StrictModel):
    requirement: Requirement
    status: Status
    explanation: str
    profile_evidence: str | None


class Report(StrictModel):
    company: str
    extraction_mode: Literal["demo", "llm"]
    decision: Literal["blocked", "review", "prequalified"]
    findings: list[Finding]
    missing_documents: list[str]
    disqualification_risks: list[str]
    warnings: list[str]
