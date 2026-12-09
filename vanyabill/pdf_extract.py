"""Pure-Python PDF layout text extraction with optional pdftotext support."""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import zlib
from pathlib import Path

PDFTOTEXT_CANDIDATES = (
    "/opt/homebrew/bin/pdftotext",
    "/usr/local/bin/pdftotext",
    "/usr/bin/pdftotext",
)


def find_pdftotext(requested: str | None = None) -> str | None:
    candidate = requested or os.environ.get("VANYABILL_PDFTOTEXT") or shutil.which("pdftotext")
    if not candidate:
        candidate = next((p for p in PDFTOTEXT_CANDIDATES if Path(p).is_file()), None)
    if candidate and Path(candidate).is_file():
        return str(candidate)
    return None


def _parse_pdf_objects(raw: bytes) -> dict[int, tuple[bytes, bytes | None]]:
    objs: dict[int, tuple[bytes, bytes | None]] = {}
    for m in re.finditer(rb"(\d+)\s+(\d+)\s+obj\b", raw):
        oid = int(m.group(1))
        start = m.end()
        chunk = raw[start : start + 4096]
        sm = re.search(rb"stream\r?\n", chunk)
        em = re.search(rb"\bendobj\b", chunk)
        if sm and (not em or sm.start() < em.start()):
            dict_part = chunk[: sm.start()]
            lm = re.search(rb"/Length\s+(\d+)", dict_part)
            s_start = start + sm.end()
            if lm:
                s_data = raw[s_start : s_start + int(lm.group(1))]
            else:
                e_m = re.search(rb"\r?\nendstream", raw[s_start:])
                s_data = raw[s_start : s_start + e_m.start()] if e_m else b""
            objs[oid] = (dict_part, s_data)
        else:
            e_m = re.search(rb"\bendobj\b", raw[start:])
            dict_part = raw[start : start + e_m.start()] if e_m else chunk
            objs[oid] = (dict_part, None)

    # Expand PDF 1.5+ compressed object streams (/ObjStm)
    for _, (dpart, sdata) in list(objs.items()):
        if sdata is None or b"/ObjStm" not in dpart:
            continue
        try:
            dec = zlib.decompress(sdata) if b"/FlateDecode" in dpart else sdata
        except Exception:
            continue
        fm = re.search(rb"/First\s+(\d+)", dpart)
        first = int(fm.group(1)) if fm else 0
        tokens = dec[:first].decode("latin1", "ignore").split()
        entries = [(int(tokens[i]), int(tokens[i + 1])) for i in range(0, len(tokens) - 1, 2)]
        for idx, (sub_id, off) in enumerate(entries):
            end = first + entries[idx + 1][1] if idx + 1 < len(entries) else len(dec)
            if sub_id not in objs:
                objs[sub_id] = (dec[first + off : end], None)
    return objs


def _decompress_obj(pair: tuple[bytes, bytes | None]) -> bytes:
    dpart, sdata = pair
    if sdata is None:
        return b""
    if b"/FlateDecode" in dpart:
        return zlib.decompress(sdata)
    return sdata


def _parse_cmap(text: str) -> tuple[dict[bytes, str], int]:
    mp: dict[bytes, str] = {}
    code_len = 1
    for sec in re.findall(r"beginbfchar(.*?)endbfchar", text, re.S):
        for src, dst in re.findall(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>", sec):
            b_src = bytes.fromhex(src)
            code_len = max(code_len, len(b_src))
            mp[b_src] = bytes.fromhex(dst).decode("utf-16-be", "ignore")
    for sec in re.findall(r"beginbfrange(.*?)endbfrange", text, re.S):
        for s1, s2, d1 in re.findall(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>", sec):
            a, b, d = int(s1, 16), int(s2, 16), int(d1, 16)
            n = len(s1) // 2
            code_len = max(code_len, n)
            dst_len = max(2, len(d1) // 2)
            for code in range(a, b + 1):
                val = (d + (code - a)).to_bytes(dst_len, "big")
                mp[code.to_bytes(n, "big")] = val.decode("utf-16-be", "ignore")
    return mp, code_len


def _decode_pdf_literal(raw_str: str) -> str:
    return (
        raw_str.replace(r"\(", "(")
        .replace(r"\)", ")")
        .replace(r"\\", "\\")
        .replace(r"\n", "\n")
        .replace(r"\r", "\r")
        .replace(r"\t", "\t")
    )


def _decode_hex(hx: str, cmap_info: tuple[dict[bytes, str], int] | None) -> str:
    b = bytes.fromhex(hx)
    if not cmap_info or not cmap_info[0]:
        return b.decode("latin1", "ignore")
    cmap, code_len = cmap_info
    out: list[str] = []
    i = 0
    while i < len(b):
        matched = False
        for klen in (code_len, 2, 1):
            if i + klen <= len(b) and b[i : i + klen] in cmap:
                out.append(cmap[b[i : i + klen]])
                i += klen
                matched = True
                break
        if not matched:
            i += 1
    return "".join(out)


def _find_pages_ordered(objs: dict[int, tuple[bytes, bytes | None]]) -> list[int]:
    pages: list[int] = []
    for oid, (dpart, sdata) in objs.items():
        if sdata is None and re.search(rb"/Type\s*/Page\b(?!s)", dpart):
            pages.append(oid)
    pages.sort()
    return pages


def extract_pdf_text_pure(pdf_path: Path) -> str:
    raw = pdf_path.read_bytes()
    objs = _parse_pdf_objects(raw)

    font_cmaps: dict[int, tuple[dict[bytes, str], int]] = {}
    for oid, (dpart, _) in objs.items():
        m = re.search(rb"/ToUnicode\s+(\d+)\s+0\s+R", dpart)
        if m and int(m.group(1)) in objs:
            try:
                cmap_txt = _decompress_obj(objs[int(m.group(1))]).decode("latin1", "ignore")
                font_cmaps[oid] = _parse_cmap(cmap_txt)
            except Exception:
                pass

    global_font_map: dict[str, tuple[dict[bytes, str], int]] = {}
    for _, (dpart, _) in objs.items():
        for fname, foid in re.findall(rb"/(F\d+)\s+(\d+)\s+0\s+R", dpart):
            if int(foid) in font_cmaps:
                global_font_map[fname.decode()] = font_cmaps[int(foid)]

    page_ids = _find_pages_ordered(objs)
    content_groups: list[list[bytes]] = []
    if page_ids:
        for pid in page_ids:
            dpart, _ = objs[pid]
            c_ids: list[int] = []
            arr_m = re.search(rb"/Contents\s*\[(.*?)\]", dpart, re.S)
            if arr_m:
                c_ids = [int(x) for x in re.findall(rb"(\d+)\s+0\s+R", arr_m.group(1))]
            else:
                one_m = re.search(rb"/Contents\s+(\d+)\s+0\s+R", dpart)
                if one_m:
                    c_ids = [int(one_m.group(1))]
            streams: list[bytes] = []
            for cid in c_ids:
                if cid in objs and objs[cid][1] is not None:
                    try:
                        streams.append(_decompress_obj(objs[cid]))
                    except Exception:
                        pass
            if streams:
                content_groups.append(streams)

    if not content_groups:
        fallback: list[bytes] = []
        for _, pair in sorted(objs.items()):
            if pair[1] is not None and b"/Filter" in pair[0] and b"/Image" not in pair[0] and b"/ObjStm" not in pair[0]:
                try:
                    dec = _decompress_obj(pair)
                    if b"TJ" in dec or b"Tj" in dec:
                        fallback.append(dec)
                except Exception:
                    pass
        if fallback:
            content_groups.append(fallback)

    token_re = re.compile(
        r"/(F\d+)\s+[\d.]+\s+Tf"
        r"|([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+Tm"
        r"|([-\d.]+)\s+([-\d.]+)\s+Td"
        r"|\[(.*?)\]\s*TJ"
        r"|<([0-9A-Fa-f]+)>\s*Tj"
        r"|\(((?:\\.|[^\\)])*)\)\s*Tj",
        re.S,
    )

    page_texts: list[str] = []
    for streams in content_groups:
        rows: list[tuple[float, float, str]] = []
        cur_font: str | None = None
        x, y = 0.0, 0.0
        for raw_stream in streams:
            dec = raw_stream.decode("latin1", "ignore")
            if "TJ" not in dec and "Tj" not in dec:
                continue
            for tok in token_re.finditer(dec):
                if tok.group(1):
                    cur_font = tok.group(1)
                elif tok.group(2):
                    x, y = float(tok.group(6)), float(tok.group(7))
                elif tok.group(8):
                    x += float(tok.group(8))
                    y += float(tok.group(9))
                elif tok.group(10) is not None:
                    cmap_info = global_font_map.get(cur_font or "")
                    parts: list[str] = []
                    for piece in re.finditer(r"<([0-9A-Fa-f]+)>|\(((?:\\.|[^\\)])*)\)", tok.group(10), re.S):
                        if piece.group(1):
                            parts.append(_decode_hex(piece.group(1), cmap_info))
                        elif piece.group(2) is not None:
                            parts.append(_decode_pdf_literal(piece.group(2)))
                    txt = "".join(parts)
                    if txt:
                        rows.append((round(y, 1), round(x, 1), txt))
                elif tok.group(11) is not None:
                    txt = _decode_hex(tok.group(11), global_font_map.get(cur_font or ""))
                    if txt:
                        rows.append((round(y, 1), round(x, 1), txt))
                elif tok.group(12) is not None:
                    txt = _decode_pdf_literal(tok.group(12))
                    if txt:
                        rows.append((round(y, 1), round(x, 1), txt))

        rows.sort(key=lambda t: (t[0], t[1]))
        lines: list[str] = []
        cur_y: float | None = None
        buf: list[str] = []
        prev_x = 0.0
        for ly, lx, lt in rows:
            if cur_y is None or abs(ly - cur_y) > 4.0:
                if buf:
                    line = "".join(buf).strip()
                    if line:
                        lines.append(line)
                cur_y = ly
                buf = [lt]
                prev_x = lx
            else:
                if lx - prev_x > 25.0:
                    buf.append("    " + lt)
                else:
                    buf.append(lt)
                prev_x = lx
        if buf:
            line = "".join(buf).strip()
            if line:
                lines.append(line)
        if lines:
            page_texts.append("\n".join(lines))

    return "\n".join(page_texts)


def extract_pdf_text(pdf_path: Path, pdftotext_bin: str | None = None) -> str:
    exe = pdftotext_bin or find_pdftotext()
    if exe:
        result = subprocess.run(
            [exe, "-layout", str(pdf_path), "-"],
            check=True,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=45,
        )
        if result.stdout.strip():
            return result.stdout.replace("\r", "")
    text = extract_pdf_text_pure(pdf_path)
    if not text.strip():
        raise ValueError("PDF has no extractable text; OCR review is required")
    return text
