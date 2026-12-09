from __future__ import annotations

from dataclasses import dataclass
import io
import re
import zlib

from .ports import DocumentParserPort, PdfExtractorPort

_HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")
_LATEX_SECTION_RE = re.compile(r"^\\(section|subsection|subsubsection)\*?\{(.+?)\}\s*$")
_SLUG_RE = re.compile(r"[^a-z0-9]+")


class UnreadableDocumentError(ValueError):
    """Raised when an uploaded manual is corrupt, unreadable, or yields zero extractable text."""

    def __init__(self, message: str, *, requires_ocr: bool = False) -> None:
        super().__init__(message)
        self.requires_ocr = requires_ocr


@dataclass(frozen=True)
class ParsedSectionDraft:
    heading_path: str
    anchor: str
    content: str
    page_number: int | None = None


def _slugify(text: str) -> str:
    slug = _SLUG_RE.sub("-", text.lower()).strip("-")
    return slug or "section"


class MarkdownDocumentParser:
    """Splits Markdown manuals by ATX heading hierarchy preserving section paths and anchors."""

    def parse(self, raw_bytes: bytes, *, default_title: str = "Document") -> list[ParsedSectionDraft]:
        try:
            text = raw_bytes.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise UnreadableDocumentError("Markdown file is not valid UTF-8 text") from exc

        stripped = text.strip()
        if not stripped:
            raise UnreadableDocumentError("Markdown document is empty")

        lines = text.splitlines()
        stack: list[tuple[int, str]] = []
        sections: list[ParsedSectionDraft] = []
        current_path = default_title
        current_anchor = _slugify(default_title)
        buf: list[str] = []

        def _flush() -> None:
            body = "\n".join(buf).strip()
            if body:
                sections.append(
                    ParsedSectionDraft(
                        heading_path=current_path,
                        anchor=current_anchor,
                        content=body,
                        page_number=None,
                    )
                )
            buf.clear()

        for line in lines:
            m = _HEADING_RE.match(line)
            if m:
                _flush()
                level = len(m.group(1))
                title = m.group(2).strip()
                while stack and stack[-1][0] >= level:
                    stack.pop()
                stack.append((level, title))
                current_path = " > ".join(item[1] for item in stack)
                current_anchor = _slugify(title)
            else:
                buf.append(line)
        _flush()

        if not sections:
            raise UnreadableDocumentError("Markdown document produced no readable sections")
        return sections


class PlainTextDocumentParser:
    """Splits plain text (.txt) manuals by blank-line paragraphs preserving reproducible anchors."""

    def parse(self, raw_bytes: bytes, *, default_title: str = "Text Manual") -> list[ParsedSectionDraft]:
        try:
            text = raw_bytes.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise UnreadableDocumentError("Plain text file is not valid UTF-8") from exc
        stripped = text.strip()
        if not stripped:
            raise UnreadableDocumentError("Plain text document is empty")

        paragraphs = [p.strip() for p in re.split(r"\r?\n\s*\r?\n", stripped) if p.strip()]
        drafts: list[ParsedSectionDraft] = []
        for idx, para in enumerate(paragraphs, 1):
            first_line = para.splitlines()[0].strip()[:60]
            drafts.append(
                ParsedSectionDraft(
                    heading_path=f"{default_title} > {first_line}" if len(paragraphs) > 1 else default_title,
                    anchor=f"para-{idx}-{_slugify(first_line)[:24]}",
                    content=para,
                    page_number=None,
                )
            )
        return drafts


class LatexDocumentParser:
    """Splits LaTeX (.tex) manuals by \\section / \\subsection / \\subsubsection hierarchy."""

    def parse(self, raw_bytes: bytes, *, default_title: str = "LaTeX Manual") -> list[ParsedSectionDraft]:
        try:
            text = raw_bytes.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise UnreadableDocumentError("LaTeX file is not valid UTF-8") from exc
        if not text.strip():
            raise UnreadableDocumentError("LaTeX document is empty")

        level_map = {"section": 1, "subsection": 2, "subsubsection": 3}
        stack: list[tuple[int, str]] = []
        sections: list[ParsedSectionDraft] = []
        current_path = default_title
        current_anchor = _slugify(default_title)
        buf: list[str] = []

        def _flush() -> None:
            body = "\n".join(buf).strip()
            if body:
                sections.append(
                    ParsedSectionDraft(
                        heading_path=current_path,
                        anchor=current_anchor,
                        content=body,
                        page_number=None,
                    )
                )
            buf.clear()

        for line in text.splitlines():
            clean_line = line.strip()
            # Ignore LaTeX preamble commands when outside body
            if clean_line.startswith(("\\documentclass", "\\usepackage", "\\begin{document}", "\\end{document}")):
                continue
            m = _LATEX_SECTION_RE.match(clean_line)
            if m:
                _flush()
                lvl = level_map[m.group(1)]
                title = m.group(2).strip()
                while stack and stack[-1][0] >= lvl:
                    stack.pop()
                stack.append((lvl, title))
                current_path = " > ".join(item[1] for item in stack)
                current_anchor = _slugify(title)
            else:
                buf.append(line)
        _flush()
        if not sections:
            raise UnreadableDocumentError("LaTeX document produced no readable sections")
        return sections


class ParserRegistry:
    """Markdown-first pluggable DocumentParserPort registry extensible to .txt, .tex, and optional .pdf."""

    def __init__(self, *, pdf_extractor: PdfExtractorPort | None = None) -> None:
        self._parsers: dict[str, DocumentParserPort] = {
            "markdown": MarkdownDocumentParser(),
            "text": PlainTextDocumentParser(),
            "latex": LatexDocumentParser(),
        }
        self._pdf_extractor = pdf_extractor or StdlibPdfExtractor()

    def register(self, source_format: str, parser: DocumentParserPort) -> None:
        self._parsers[source_format] = parser

    def parse(self, *, source_format: str, raw_bytes: bytes, default_title: str = "Document") -> list[ParsedSectionDraft]:
        if source_format == "pdf":
            return parse_pdf_document(raw_bytes, extractor=self._pdf_extractor, default_title=default_title)
        parser = self._parsers.get(source_format)
        if parser is None:
            raise ValueError(f"Unsupported source_format: {source_format!r}")
        return parser.parse(raw_bytes, default_title=default_title)


def _unescape_pdf_literal(raw: bytes) -> str:
    out = bytearray()
    i = 0
    n = len(raw)
    while i < n:
        ch = raw[i]
        if ch == 92 and i + 1 < n:  # backslash
            nxt = raw[i + 1]
            escape_map = {ord("n"): 10, ord("r"): 13, ord("t"): 9, ord("b"): 8, ord("f"): 12}
            if nxt in escape_map:
                out.append(escape_map[nxt])
                i += 2
                continue
            out.append(nxt)
            i += 2
            continue
        out.append(ch)
        i += 1
    return out.decode("utf-8", errors="replace")


def _extract_pdf_text_from_stream(stream_bytes: bytes) -> str:
    """Extract literal strings from PDF BT...ET text operators (Tj / TJ / ' / \")."""
    chunks: list[str] = []
    # Find BT ... ET blocks (or fallback to scanning operators directly)
    bt_blocks = re.findall(rb"BT(.*?)ET", stream_bytes, flags=re.DOTALL)
    blocks = bt_blocks if bt_blocks else [stream_bytes]
    for block in blocks:
        # Match TJ arrays: [(abc) -20 (def)] TJ
        for arr_match in re.finditer(rb"\[(.*?)\]\s*TJ", block, flags=re.DOTALL):
            inner = arr_match.group(1)
            parts = [_unescape_pdf_literal(m.group(1)) for m in re.finditer(rb"\(((?:\\.|[^\\)])*)\)", inner)]
            if parts:
                chunks.append("".join(parts))
        # Match Tj / ' / " single literals: (hello) Tj
        cleaned = re.sub(rb"\[.*?\]\s*TJ", b" ", block, flags=re.DOTALL)
        for lit_match in re.finditer(rb"\(((?:\\.|[^\\)])*)\)\s*(?:Tj|'|\" )", cleaned):
            chunks.append(_unescape_pdf_literal(lit_match.group(1)))
    return "\n".join(part.strip() for part in chunks if part.strip()).strip()


class StdlibPdfExtractor:
    """Zero-dependency stdlib PDF text extractor supporting plain & FlateDecode text streams."""

    def extract_pages(self, raw_bytes: bytes) -> list[tuple[int, str]]:
        if not raw_bytes or not raw_bytes.lstrip().startswith(b"%PDF-"):
            raise UnreadableDocumentError("Invalid or corrupt PDF header (missing %PDF-)", requires_ocr=False)
        if b"%%EOF" not in raw_bytes and b"endobj" not in raw_bytes:
            raise UnreadableDocumentError("Truncated or corrupt PDF structure", requires_ocr=False)

        pages: list[tuple[int, str]] = []
        stream_pattern = re.compile(rb"(<<.*?>>)\s*stream\r?\n(.*?)\r?\n?endstream", flags=re.DOTALL)
        page_idx = 0
        for match in stream_pattern.finditer(raw_bytes):
            dict_bytes = match.group(1)
            data = match.group(2)
            if b"/FlateDecode" in dict_bytes:
                try:
                    data = zlib.decompress(data)
                except zlib.error as exc:
                    raise UnreadableDocumentError(
                        "Corrupt FlateDecode stream inside PDF", requires_ocr=False
                    ) from exc
            text = _extract_pdf_text_from_stream(data)
            if text:
                page_idx += 1
                pages.append((page_idx, text))

        if not pages:
            # Valid PDF envelope with no extractable text (e.g., scanned image PDF) -> requires OCR
            raise UnreadableDocumentError(
                "PDF contains no extractable text layer; optical character recognition (OCR) is required",
                requires_ocr=True,
            )
        return pages


class OptionalPypdfExtractor:
    """Optional `pypdf` adapter implementing `PdfExtractorPort` when `pypdf` is installed."""

    def extract_pages(self, raw_bytes: bytes) -> list[tuple[int, str]]:
        try:
            import pypdf  # type: ignore[import-not-found]
        except ImportError as exc:
            raise ImportError("pypdf is not installed; use StdlibPdfExtractor or install pypdf") from exc
        try:
            reader = pypdf.PdfReader(io.BytesIO(raw_bytes))
        except Exception as exc:
            raise UnreadableDocumentError(f"Corrupt PDF: {exc}", requires_ocr=False) from exc
        pages: list[tuple[int, str]] = []
        for idx, page in enumerate(reader.pages, 1):
            text = (page.extract_text() or "").strip()
            if text:
                pages.append((idx, text))
        if not pages:
            raise UnreadableDocumentError("PDF contains no extractable text; OCR required", requires_ocr=True)
        return pages


def parse_pdf_document(
    raw_bytes: bytes,
    *,
    extractor: PdfExtractorPort | None = None,
    default_title: str = "PDF Manual",
) -> list[ParsedSectionDraft]:
    pdf_extractor = extractor or StdlibPdfExtractor()
    pages = pdf_extractor.extract_pages(raw_bytes)
    drafts: list[ParsedSectionDraft] = []
    for page_num, text in pages:
        first_line = next((ln.strip() for ln in text.splitlines() if ln.strip()), f"Page {page_num}")
        heading = f"{default_title} > {first_line[:60]}"
        drafts.append(
            ParsedSectionDraft(
                heading_path=heading,
                anchor=f"page-{page_num}",
                content=text,
                page_number=page_num,
            )
        )
    return drafts


def build_simple_pdf(pages: list[str], *, compress: bool = True) -> bytes:
    """Generate a valid minimal PDF (with plain or FlateDecode text streams) for offline tests."""
    objects: list[bytes] = []
    # Obj 1: Catalog, Obj 2: Pages
    page_obj_ids: list[int] = []
    next_id = 3
    page_entries: list[tuple[int, int, bytes]] = []
    for text in pages:
        page_id = next_id
        stream_id = next_id + 1
        next_id += 2
        page_obj_ids.append(page_id)
        ops = [b"BT /F1 12 Tf 72 720 Td"]
        for line in text.splitlines():
            escaped = (
                line.replace("\\", "\\\\")
                .replace("(", "\\(")
                .replace(")", "\\)")
                .encode("utf-8")
            )
            ops.append(b"(" + escaped + b") Tj T*")
        ops.append(b"ET")
        stream_raw = b"\n".join(ops)
        page_entries.append((page_id, stream_id, stream_raw))

    kids = b" ".join(f"{pid} 0 R".encode("ascii") for pid in page_obj_ids)
    objects.append(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")
    objects.append(f"2 0 obj\n<< /Type /Pages /Count {len(page_obj_ids)} /Kids [".encode("ascii") + kids + b"] >>\nendobj\n")

    for page_id, stream_id, stream_raw in page_entries:
        objects.append(
            f"{page_id} 0 obj\n<< /Type /Page /Parent 2 0 R /Contents {stream_id} 0 R >>\nendobj\n".encode("ascii")
        )
        if compress:
            payload = zlib.compress(stream_raw)
            header = f"{stream_id} 0 obj\n<< /Length {len(payload)} /Filter /FlateDecode >>\nstream\n".encode("ascii")
        else:
            payload = stream_raw
            header = f"{stream_id} 0 obj\n<< /Length {len(payload)} >>\nstream\n".encode("ascii")
        objects.append(header + payload + b"\nendstream\nendobj\n")

    buf = bytearray(b"%PDF-1.4\n")
    for obj in objects:
        buf.extend(obj)
    buf.extend(b"%%EOF\n")
    return bytes(buf)
