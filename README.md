# TenderLens

Tender eligibility review for teams deciding whether to bid on a procurement opportunity. Tender documents often scatter mandatory conditions across several sections. TenderLens extracts those conditions, compares them with a structured corporate profile, and produces a review with evidence for each finding.

## What the product does

- Reads up to five tender documents in PDF, DOCX, Markdown or plain text format.
- Extracts required and preferred documents, certifications, capabilities, minimum numeric criteria and conditions requiring manual review.
- Checks company evidence and numerical minimums deterministically using `Decimal` arithmetic.
- Identifies mandatory gaps, unmet minimums, missing documents and requirements needing interpretation.
- Cites the tender filename, page (or text section), and exact source quotation for every finding. The browser can open the original uploaded source, with PDF page navigation where supported.
- Exports a structured JSON report; optionally stores the report in PostgreSQL for retrieval by ID.

## Run locally

Requires Python 3.11+ and [uv](https://docs.astral.sh/uv/).

```bash
uv sync --locked
uv run --locked uvicorn tenderlens.app:app --host 127.0.0.1 --port 8000
```

Open <http://127.0.0.1:8000> and select **Run sample review**. The synthetic example runs entirely locally without an API key, database, or external services.

To analyze unlabelled tender documents with the structured-output extractor, set `OPENAI_API_KEY` in your local shell. `OPENAI_MODEL` is optional and defaults to `gpt-4.1-mini`. Select LLM extraction in the UI when submitting documents. This mode sends extracted tender text to OpenAI. The company profile remains local.

For report persistence, run the optional PostgreSQL service before starting the API.

```bash
docker compose up -d --wait
export DATABASE_URL=postgresql://tenderlens:local-dev-only@127.0.0.1:5441/tenderlens
uv run --locked uvicorn tenderlens.app:app --host 127.0.0.1 --port 8000
```

## Example review

The synthetic Northshore Municipal Transit Authority tender seeks fleet maintenance and parts supply. Aster Fleet Services submits a company profile with the required incorporation certificate and ISO 9001 certification.

| Requirement | Company evidence | Mandatory result |
|---|---|---|
| Tax clearance certificate | Not listed | Missing |
| Annual turnover of at least EUR 1.2m | EUR 1.38m | Pass |
| Public liability insurance of at least EUR 2m | EUR 1.5m | Fail |
| Disclose conflicts of interest | Requires human interpretation | Review |

The sample reports a **blocked** decision because of the missing tax clearance certificate and insufficient insurance coverage. The conflict-of-interest provision is also marked for review. Each result includes the quoted tender passage and its source location.

Use the supplied example documents via the dashboard or the API.

```bash
curl -s -X POST http://127.0.0.1:8000/api/demo
```

To upload your own tender and corporate profile, prepare a profile following `demo/profile.json` and use the dashboard or multipart API.

```bash
curl -s -X POST http://127.0.0.1:8000/api/analyze \
  -F 'documents=@demo/tender.txt' \
  -F 'profile=@demo/profile.json' \
  -F 'mode=demo'
```

For unlabelled documents, set `mode=llm`. The interactive API reference is available at <http://127.0.0.1:8000/docs>. When PostgreSQL is enabled, the response includes a `report_id` for `GET /api/reports/{report_id}`. Use `GET /api/reports/{report_id}/findings.csv` to download a spreadsheet-friendly checklist with evidence, page references and explanations.

## Architecture

```text
Tender PDF, DOCX, text ──→ page/section extraction ──→ structured requirements
                                                            │
                                               exact quote verification
                                                            │
Company profile JSON ──→ normalized evidence lookup ──→ deterministic checks
                                                            │
                                             eligibility & risk report
                                                │                  │
                                            Web / JSON      PostgreSQL (optional)
```

The LLM is used to turn heterogeneous prose into a constrained requirement schema. Tender pages are processed in bounded overlapping chunks, and model-produced source citations are checked against the supplied text. Invalid citations fail the extraction. The assessment uses normalized lookups and exact decimal comparison against the user-provided evidence. The demo extractor recognizes the explicit labels in the supplied synthetic tender so its output is reproducible and independent of a provider.

A required condition with missing evidence or an insufficient numeric value blocks the review. Unresolved mandatory judgments or incomplete extraction yield `review`. If all extracted mandatory conditions pass and no extraction warning exists, the result is `prequalified`, subject to human approval. Preferred requirements are shown in the report without blocking eligibility.

## Tests

```bash
uv run --locked pytest -q
```

The suite covers financial boundaries, status classification, required versus preferred requirements, source validation, document parsing, uploads, sample review, failure handling and report retrieval. PostgreSQL round-trip testing is enabled with the supplied local database.

```bash
TENDERLENS_TEST_DATABASE_URL=postgresql://tenderlens:local-dev-only@127.0.0.1:5441/tenderlens \
  uv run --locked pytest -q
```

## Limitations

- Scanned, encrypted, and image-only PDF pages require separate OCR. DOCX and text citations use logical sections rather than print-layout pages.
- AI extraction may omit or misinterpret clauses. Quote validation proves the quote exists; it does not validate the entire interpretation or completeness. The final decision requires independent tender review.
- Evidence uses normalized profile field names and listed items. The system does not authenticate company certificates or automatically resolve aliases, units and equivalent certifications.
- Complex obligations, upper bounds, deadlines and ambiguous criteria remain manual. The profile format expects numeric metrics in the stated units.
- LLM mode requires provider access and was designed for bounded documents (40 chunks). Provider refusals, malformed output and unverifiable citations return explicit errors.
- The service is a local single-user MVP. Stored reports contain company evidence and source excerpts. Original uploaded files are held for the processing request and browser source links are session-local. No authentication, access control or document retention policy is implemented.
