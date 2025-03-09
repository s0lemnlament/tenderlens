import io
from dataclasses import dataclass
from pathlib import Path
from xml.etree import ElementTree
from zipfile import BadZipFile, ZipFile

from pypdf import PdfReader


MAX_FILE_BYTES = 10 * 1024 * 1024
MAX_PAGES = 100
MAX_PAGE_CHARS = 100_000
WORD_NAMESPACE = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}


@dataclass(frozen=True)
class Page:
    filename: str
    number: int
    text: str


def read_document(filename: str, data: bytes) -> list[Page]:
    if not data or len(data) > MAX_FILE_BYTES:
        raise ValueError("document must contain 1 byte to 10 MiB")
    filename = Path(filename.replace("\\", "/")).name
    suffix = Path(filename).suffix.lower()
    try:
        if suffix == ".pdf":
            reader = PdfReader(io.BytesIO(data))
            if reader.is_encrypted:
                raise ValueError("encrypted PDFs are unsupported")
            if len(reader.pages) > MAX_PAGES:
                raise ValueError("PDF has too many pages")
            texts = [page.extract_text() or "" for page in reader.pages]
            if any(not text.strip() for text in texts):
                raise ValueError("PDF contains a page without extractable text; run OCR first")
        elif suffix == ".docx":
            texts = [_docx_text(data)]
        elif suffix in {".txt", ".md"}:
            texts = data.decode("utf-8-sig").split("\f")
        else:
            raise ValueError("supported document formats are PDF, DOCX, TXT, and Markdown")
    except (UnicodeDecodeError, BadZipFile, KeyError, ElementTree.ParseError) as exc:
        raise ValueError("invalid or unreadable document") from exc
    except Exception as exc:
        if isinstance(exc, ValueError):
            raise
        raise ValueError("could not read document") from exc

    if len(texts) > MAX_PAGES:
        raise ValueError("document has too many pages")
    if any(len(text) > MAX_PAGE_CHARS for text in texts):
        raise ValueError("a page exceeds the text limit")
    pages = [Page(filename, index, text) for index, text in enumerate(texts, 1) if text.strip()]
    if not pages:
        raise ValueError("document contains no extractable text")
    return pages


def _docx_text(data: bytes) -> str:
    with ZipFile(io.BytesIO(data)) as archive:
        member = archive.getinfo("word/document.xml")
        if member.file_size > MAX_FILE_BYTES:
            raise ValueError("DOCX content exceeds the size limit")
        root = ElementTree.fromstring(archive.read(member))
    paragraphs = root.findall(".//w:p", WORD_NAMESPACE)
    def paragraph_text(paragraph):
        parts = []
        for node in paragraph.iter():
            if node.tag == f"{{{WORD_NAMESPACE['w']}}}t":
                parts.append(node.text or "")
            elif node.tag == f"{{{WORD_NAMESPACE['w']}}}tab":
                parts.append("\t")
            elif node.tag in {f"{{{WORD_NAMESPACE['w']}}}br", f"{{{WORD_NAMESPACE['w']}}}cr"}:
                parts.append("\n")
        return "".join(parts)

    return "\n".join(paragraph_text(paragraph) for paragraph in paragraphs)
