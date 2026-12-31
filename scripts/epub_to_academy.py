#!/usr/bin/env python3
"""Unpack an EPUB file into NexForge Academy JSON chapters (stdlib only)."""

import json
import posixpath
import re
import sys
import zipfile
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path


class TextExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.skip_depth = 0
        self.in_pre = False
        self.title = ""
        self.in_heading = False
        self.chunks: list[str] = []
        self.code_blocks: list[str] = []
        self._buf: list[str] = []

    def handle_starttag(self, tag: str, attrs) -> None:
        if tag in ("script", "style", "head"):
            self.skip_depth += 1
        elif tag in ("h1", "h2") and not self.title:
            self.in_heading = True
        elif tag == "pre":
            self._flush_text()
            self.in_pre = True
        elif tag in ("p", "div", "br", "li", "h1", "h2", "h3", "h4"):
            self._flush_text()

    def handle_endtag(self, tag: str) -> None:
        if tag in ("script", "style", "head") and self.skip_depth > 0:
            self.skip_depth -= 1
        elif tag in ("h1", "h2"):
            self.in_heading = False
            self._flush_text()
        elif tag == "pre" and self.in_pre:
            code = "".join(self._buf).strip("\n")
            if code.strip():
                self.code_blocks.append(code)
            self._buf.clear()
            self.in_pre = False
        elif tag in ("p", "div", "li", "h3", "h4"):
            self._flush_text()

    def handle_data(self, data: str) -> None:
        if self.skip_depth > 0:
            return
        if self.in_heading and not self.title:
            cleaned = data.strip()
            if cleaned:
                self.title = cleaned
        self._buf.append(data)

    def _flush_text(self) -> None:
        if self.in_pre:
            return
        text = re.sub(r"\s+", " ", "".join(self._buf)).strip()
        if text:
            self.chunks.append(text)
        self._buf.clear()

    def finish(self) -> tuple[str, str, str]:
        self._flush_text()
        body = "\n\n".join(self.chunks)
        sample_code = self.code_blocks[0] if self.code_blocks else "# Edit and run your experiment here\nprint('ready')\n"
        return self.title, body, sample_code


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:60] or "chapter"


def local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def unpack_epub(epub_path: Path, out_dir: Path, max_chapters: int = 500) -> int:
    out_dir.mkdir(parents=True, exist_ok=True)
    book_slug = slugify(epub_path.stem)
    written = 0

    with zipfile.ZipFile(epub_path, "r") as zf:
        container = ET.fromstring(zf.read("META-INF/container.xml"))
        opf_path = ""
        for elem in container.iter():
            if local_name(elem.tag) == "rootfile":
                opf_path = elem.attrib.get("full-path", "")
                break
        if not opf_path:
            raise RuntimeError("Could not find content.opf in META-INF/container.xml")

        opf_dir = posixpath.dirname(opf_path)
        opf = ET.fromstring(zf.read(opf_path))

        manifest: dict[str, tuple[str, str]] = {}
        spine_ids: list[str] = []
        for elem in opf.iter():
            name = local_name(elem.tag)
            if name == "item":
                manifest[elem.attrib["id"]] = (
                    elem.attrib.get("href", ""),
                    elem.attrib.get("media-type", ""),
                )
            elif name == "itemref":
                spine_ids.append(elem.attrib["idref"])

        for idx, idref in enumerate(spine_ids, start=1):
            if written >= max_chapters:
                break
            if idref not in manifest:
                continue
            href, media_type = manifest[idref]
            if "html" not in media_type and not href.lower().endswith((".xhtml", ".html", ".htm")):
                continue

            member = posixpath.normpath(posixpath.join(opf_dir, href))
            if member not in zf.namelist():
                continue

            raw_html = zf.read(member).decode("utf-8", errors="replace")
            parser = TextExtractor()
            parser.feed(raw_html)
            title, body, sample_code = parser.finish()

            # Skip cover/toc fluff with barely any text
            if len(body) < 250:
                continue

            chapter_title = title or f"Chapter {written + 1}"
            words = len(body.split())
            read_minutes = max(1, round(words / 220))
            chapter_id = f"{book_slug}-{written + 1:02d}-{slugify(chapter_title)}"

            payload = {
                "id": chapter_id,
                "title": chapter_title,
                "category": book_slug,
                "readMinutes": read_minutes,
                "epubsHint": f"Imported from {epub_path.name}",
                "simple": {
                    "summary": body[:4500],
                    "analogy": "Imported textbook chapter — flip to Deep Dive or ask AI Mentor for a sarcastic senior-engineer analogy.",
                    "mistake": "Skimming the code block without running and breaking it once.",
                    "codeExample": sample_code,
                    "expectedOutput": "",
                },
                "deep": {
                    "summary": "This chapter was unpacked directly from an EPUB. Use AI Mentor (Senior Engineer mode) with the excerpt pasted into Context Preview for a bytecode/memory-level breakdown.",
                    "internals": [],
                },
                "glossary": [],
            }

            (out_dir / f"{chapter_id}.json").write_text(
                json.dumps(payload, indent=2) + "\n", encoding="utf-8"
            )
            written += 1

    return written


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python3 scripts/epub_to_academy.py <path/to/book.epub> [max_chapters]")
        sys.exit(1)
    src = Path(sys.argv[1]).expanduser()
    limit = int(sys.argv[2]) if len(sys.argv) > 2 else 500
    dest = Path.home() / ".local/share/nexforge/academy"
    count = unpack_epub(src, dest, max_chapters=limit)
    print(f"Unpacked {count} chapters from {src.name} -> {dest}")
