#!/usr/bin/env bash
set -euo pipefail

# Reproducible documentation build pipeline for Antigravity Credit Resumer v0.9.0.
# Subcommands: diagrams | pdf | check | all (default: all)

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

ARCH_DIR="$REPO_ROOT/docs/architecture"
ARCHIMATE_DIR="$ARCH_DIR/archimate"
DIAGRAMS_DIR="$ARCH_DIR/diagrams"
GRAPHS_DIR="$ARCH_DIR/graphs"
PDF_STYLE="$ARCH_DIR/pdf/style.css"
DIST_DIR="$REPO_ROOT/docs/dist"
PDF_OUTPUT="$DIST_DIR/antigravity-credit-resumer-solution-architecture.pdf"

usage() {
  cat <<'EOF'
Usage: scripts/build-docs.sh [diagrams|pdf|check|check-publish <dir>|all]

Subcommands:
  diagrams             Validate ArchiMate XML and render PlantUML (ArchiMate + C4), D2, and Python SVG graphs.
  pdf                  Assemble executive A4 PDF via per-chapter pandoc + weasyprint into docs/dist/ with orphan-page gate.
  check                Verify relative links, U+2194, privacy leaks, status summary freshness, and architecture drift/tests.
  check-publish <dir>  Fail-closed privacy and excluded-directory gate for the public airlock dir.
  all                  Run diagrams, pdf, and check in sequence (default).
EOF
}

require_cmd() {
  local cmd="$1"
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "ERROR: required command '$cmd' not found on PATH." >&2
    exit 1
  fi
}

cmd_diagrams() {
  echo "==> [diagrams] Validating ArchiMate 3.2 Open Exchange XML..."
  require_cmd python3

  python3 - "$ARCHIMATE_DIR/model.archimate.xml" <<'PY'
import sys
import xml.etree.ElementTree as ET

xml_path = sys.argv[1]
tree = ET.parse(xml_path)
root = tree.getroot()

def local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag

elements = set()
relationships = {}
views = set()
errors = []

for elem in root.iter():
    t = local(elem.tag)
    ident = elem.attrib.get("identifier")
    if t == "element":
        if not ident:
            errors.append("Found <element> without identifier attribute.")
        elif ident in elements:
            errors.append(f"Duplicate element identifier: {ident}")
        else:
            elements.add(ident)
    elif t == "relationship":
        if not ident:
            errors.append("Found <relationship> without identifier attribute.")
        elif ident in relationships:
            errors.append(f"Duplicate relationship identifier: {ident}")
        else:
            relationships[ident] = (
                elem.attrib.get("source"),
                elem.attrib.get("target"),
            )
    elif t == "view":
        if not ident:
            errors.append("Found <view> without identifier attribute.")
        elif ident in views:
            errors.append(f"Duplicate view identifier: {ident}")
        else:
            views.add(ident)

valid_endpoints = elements | set(relationships.keys())
for rel_id, (src, tgt) in relationships.items():
    if src not in valid_endpoints:
        errors.append(f"Relationship {rel_id} has dangling source: {src}")
    if tgt not in valid_endpoints:
        errors.append(f"Relationship {rel_id} has dangling target: {tgt}")

all_known_ids = elements | set(relationships.keys()) | views
for elem in root.iter():
    if local(elem.tag) == "item":
        ref = elem.attrib.get("identifierRef")
        if ref and ref not in all_known_ids:
            errors.append(f"Organization <item> references unknown identifierRef: {ref}")

for elem in root.iter():
    if local(elem.tag) == "view":
        view_id = elem.attrib.get("identifier", "<unnamed>")
        view_nodes = set()
        for child in elem.iter():
            if local(child.tag) == "node":
                nid = child.attrib.get("identifier")
                eref = child.attrib.get("elementRef")
                if nid:
                    view_nodes.add(nid)
                if eref and eref not in elements:
                    errors.append(f"View {view_id} node {nid} references unknown elementRef: {eref}")
        for child in elem.iter():
            if local(child.tag) == "connection":
                cid = child.attrib.get("identifier", "<unnamed>")
                rref = child.attrib.get("relationshipRef")
                src = child.attrib.get("source")
                tgt = child.attrib.get("target")
                if rref and rref not in relationships:
                    errors.append(f"View {view_id} connection {cid} references unknown relationshipRef: {rref}")
                if src and src not in view_nodes:
                    errors.append(f"View {view_id} connection {cid} has dangling source node: {src}")
                if tgt and tgt not in view_nodes:
                    errors.append(f"View {view_id} connection {cid} has dangling target node: {tgt}")

if errors:
    for err in errors:
        print(f"XML ERROR: {err}", file=sys.stderr)
    sys.exit(1)

print(f"    ArchiMate XML OK: {len(elements)} elements, {len(relationships)} relationships, {len(views)} views.")
PY

  echo "==> [diagrams] Rendering PlantUML views (archimate/*.puml + diagrams/*.puml -> *.svg)..."
  require_cmd plantuml
  shopt -s nullglob
  local archimate_puml=("$ARCHIMATE_DIR"/*.puml)
  local diagram_puml=("$DIAGRAMS_DIR"/*.puml)
  shopt -u nullglob
  if [ "${#archimate_puml[@]}" -eq 0 ]; then
    echo "ERROR: no .puml files found in $ARCHIMATE_DIR" >&2
    exit 1
  fi
  local puml_files=("${archimate_puml[@]}" "${diagram_puml[@]}")

  plantuml -tsvg "${puml_files[@]}"

  local puml_file svg_file puml_fo_count
  for puml_file in "${puml_files[@]}"; do
    svg_file="${puml_file%.puml}.svg"
    if [ ! -s "$svg_file" ]; then
      echo "ERROR: missing or empty PlantUML SVG: $svg_file" >&2
      exit 1
    fi
    if grep -qE "Syntax Error\?|Cannot include|Assumed diagram type|plantuml-error" "$svg_file"; then
      echo "ERROR: PlantUML error marker detected in $svg_file" >&2
      exit 1
    fi
    puml_fo_count="$(grep -c "foreignObject" "$svg_file" || true)"
    if [ "$puml_fo_count" -ne 0 ]; then
      echo "ERROR: PlantUML SVG contains <foreignObject> ($puml_fo_count): $svg_file" >&2
      exit 1
    fi
  done
  echo "    PlantUML OK: ${#puml_files[@]} SVGs verified (0 error markers, 0 foreignObject)."

  echo "==> [diagrams] Rendering D2 diagrams (*.d2 -> *.svg)..."
  require_cmd d2
  shopt -s nullglob
  local d2_files=("$DIAGRAMS_DIR"/*.d2)
  shopt -u nullglob
  if [ "${#d2_files[@]}" -eq 0 ]; then
    echo "ERROR: no .d2 files found in $DIAGRAMS_DIR" >&2
    exit 1
  fi

  local d2_file base_name layout
  for d2_file in "${d2_files[@]}"; do
    base_name="$(basename "$d2_file")"
    svg_file="${d2_file%.d2}.svg"
    if [ "$base_name" = "hero-dual-host-architecture.d2" ]; then
      layout="elk"
    else
      layout="dagre"
    fi
    echo "    d2 --theme=0 --layout=$layout --pad=32 $base_name"
    d2 --theme=0 --layout="$layout" --pad=32 "$d2_file" "$svg_file"
    if [ ! -s "$svg_file" ]; then
      echo "ERROR: missing or empty D2 SVG: $svg_file" >&2
      exit 1
    fi
  done
  echo "    D2 OK: ${#d2_files[@]} SVGs rendered."

  echo "==> [diagrams] Generating quantitative SVG graphs..."
  (cd "$REPO_ROOT" && python3 "$GRAPHS_DIR/generate_graphs.py")

  shopt -s nullglob
  local graph_svgs=("$GRAPHS_DIR"/*.svg)
  shopt -u nullglob
  if [ "${#graph_svgs[@]}" -eq 0 ]; then
    echo "ERROR: no graph SVGs generated in $GRAPHS_DIR" >&2
    exit 1
  fi

  local gsvg fo_count
  for gsvg in "${graph_svgs[@]}"; do
    if [ ! -s "$gsvg" ]; then
      echo "ERROR: empty graph SVG: $gsvg" >&2
      exit 1
    fi
    fo_count="$(grep -c "foreignObject" "$gsvg" || true)"
    if [ "$fo_count" -ne 0 ]; then
      echo "ERROR: graph SVG contains <foreignObject> ($fo_count): $gsvg" >&2
      exit 1
    fi
  done
  echo "    Graphs OK: ${#graph_svgs[@]} pure-vector SVGs verified (0 foreignObject)."
}

cmd_pdf() {
  echo "==> [pdf] Building executive A4 Solution Architecture PDF..."
  require_cmd pandoc
  require_cmd weasyprint
  require_cmd rsvg-convert
  require_cmd pdftotext
  require_cmd python3

  local main_doc="$ARCH_DIR/solution-architecture.md"
  local threat_doc="$ARCH_DIR/threat-model-and-privacy.md"
  local adr_index="$ARCH_DIR/adrs/README.md"
  local status_doc="$ARCH_DIR/status-summary.md"

  if [ ! -f "$main_doc" ]; then
    echo "ERROR: missing primary architecture document: $main_doc" >&2
    exit 1
  fi
  if [ ! -f "$PDF_STYLE" ]; then
    echo "ERROR: missing WeasyPrint stylesheet: $PDF_STYLE" >&2
    exit 1
  fi

  local staging_dir
  staging_dir="$(mktemp -d)"
  # Clean up temporary staging directory on function exit/return or shell exit
  trap 'rm -rf "${staging_dir:-}"' EXIT

  mkdir -p "$staging_dir/assets" "$staging_dir/chapters" "$DIST_DIR"
  cp "$PDF_STYLE" "$staging_dir/style.css"

  python3 - "$REPO_ROOT" "$staging_dir" "$main_doc" "$threat_doc" "$adr_index" "$status_doc" <<'PY'
import re
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote

repo_root = Path(sys.argv[1]).resolve()
staging_dir = Path(sys.argv[2]).resolve()
assets_dir = staging_dir / "assets"
chapters_dir = staging_dir / "chapters"
doc_paths = [Path(p) for p in sys.argv[3:]]

# Track processed source assets so duplicates reuse the same staged asset
staged_cache: dict[Path, str] = {}

def needs_rasterization(svg_path: Path) -> tuple[bool, str]:
    """
    WeasyPrint 70.0 renders pure-vector SVGs (PlantUML ArchiMate/C4 & Python graphs)
    crisply as vectors, but renders D2 SVGs (nested <svg class="d2-... d2-svg"> +
    embedded @font-face) and <foreignObject> SVGs blank. Rasterize those to
    high-DPI PNG via rsvg-convert.
    """
    text = svg_path.read_text(encoding="utf-8", errors="replace")
    if "<foreignObject" in text or "foreignObject" in text:
        return True, "foreignObject"
    if "data-d2-version" in text or "d2-svg" in text or "@font-face" in text:
        return True, "d2/embedded-font"
    return False, "pure-vector"

def stage_asset(src_file: Path, raw_target: str) -> str:
    clean = raw_target.strip()
    if clean.startswith("<") and clean.endswith(">"):
        clean = clean[1:-1].strip()
    # Skip URLs and data URIs
    if re.match(r"^(https?://|data:|mailto:|file://)", clean, re.IGNORECASE):
        return raw_target

    # Separate optional markdown title from path
    path_part = clean
    title_part = ""
    m_title = re.match(r'^(\S+)(\s+["\'].*["\'])$', clean)
    if m_title:
        path_part = m_title.group(1)
        title_part = m_title.group(2)

    path_no_frag = path_part.split("#", 1)[0].split("?", 1)[0]
    resolved = (src_file.parent / unquote(path_no_frag)).resolve()
    if not resolved.is_file():
        print(f"    WARNING: referenced asset not found for PDF staging: {raw_target} (from {src_file})", file=sys.stderr)
        return raw_target

    if resolved in staged_cache:
        return staged_cache[resolved] + title_part

    try:
        rel_key = resolved.relative_to(repo_root).as_posix().replace("/", "__")
    except ValueError:
        rel_key = resolved.name

    if resolved.suffix.lower() == ".svg":
        rasterize, reason = needs_rasterization(resolved)
        if rasterize:
            png_name = Path(rel_key).with_suffix(".png").name
            out_png = assets_dir / png_name
            print(f"    Rasterizing SVG ({reason}) -> assets/{png_name}")
            subprocess.run(
                ["rsvg-convert", "-w", "2200", str(resolved), "-o", str(out_png)],
                check=True,
            )
            staged_rel = f"assets/{png_name}"
        else:
            out_svg = assets_dir / rel_key
            shutil.copy2(resolved, out_svg)
            staged_rel = f"assets/{rel_key}"
    else:
        out_file = assets_dir / rel_key
        shutil.copy2(resolved, out_file)
        staged_rel = f"assets/{rel_key}"

    staged_cache[resolved] = staged_rel
    return staged_rel + title_part

def strip_frontmatter(md_text: str) -> str:
    if md_text.startswith("---\n"):
        end = md_text.find("\n---\n", 4)
        if end != -1:
            return md_text[end + 5 :]
    return md_text

def chapter_stem(doc_path: Path) -> str:
    raw_stem = doc_path.stem.lower()
    if raw_stem == "readme" and doc_path.parent.name:
        raw_stem = f"{doc_path.parent.name}-{raw_stem}".lower()
    return re.sub(r"[^a-z0-9]+", "-", raw_stem).strip("-") or "chapter"

md_img_re = re.compile(r'!\[([^\]]*)\]\(([^)]+)\)')
html_img_re = re.compile(r'(<img\b[^>]*?\bsrc=["\'])([^"\']+)(["\'][^>]*>)', re.IGNORECASE)

def rewrite_markdown(src_file: Path, md_text: str) -> str:
    md_text = strip_frontmatter(md_text)

    # Rewrite outside fenced code blocks so code examples remain untouched
    lines = md_text.splitlines(keepends=True)
    out_lines = []
    in_fence = False
    fence_char = ""

    for line in lines:
        stripped = line.lstrip()
        if not in_fence and (stripped.startswith("```") or stripped.startswith("~~~")):
            in_fence = True
            fence_char = stripped[:3]
            out_lines.append(line)
            continue
        if in_fence and stripped.startswith(fence_char):
            in_fence = False
            fence_char = ""
            out_lines.append(line)
            continue
        if in_fence:
            out_lines.append(line)
            continue

        line = md_img_re.sub(
            lambda m: f"![{m.group(1)}]({stage_asset(src_file, m.group(2))})",
            line,
        )
        line = html_img_re.sub(
            lambda m: f"{m.group(1)}{stage_asset(src_file, m.group(2))}{m.group(3)}",
            line,
        )
        out_lines.append(line)

    return "".join(out_lines)

rendered_chapters: list[str] = []
for idx, doc_path in enumerate(doc_paths):
    if not doc_path.is_file():
        if idx == 0:
            print(f"ERROR: required doc missing: {doc_path}", file=sys.stderr)
            sys.exit(1)
        print(f"    Skipping optional missing doc: {doc_path}")
        continue

    stem = chapter_stem(doc_path)
    raw = doc_path.read_text(encoding="utf-8")
    rewritten = rewrite_markdown(doc_path, raw)
    chapter_md = chapters_dir / f"{idx:02d}-{stem}.md"
    chapter_md.write_text(rewritten, encoding="utf-8")

    print(f"    Rendering chapter via pandoc (--id-prefix={stem}-): {doc_path.relative_to(repo_root).as_posix()}")
    proc = subprocess.run(
        [
            "pandoc",
            str(chapter_md),
            "--from=gfm+raw_html",
            "--to=html5",
            "--no-highlight",
            f"--id-prefix={stem}-",
        ],
        check=True,
        capture_output=True,
        text=True,
    )
    rendered_chapters.append(proc.stdout.strip())

body_html = '\n<div class="chapter-break"></div>\n'.join(rendered_chapters)
combined_html = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Antigravity Credit Resumer v0.9.0 — Solution Architecture</title>
  <link rel="stylesheet" href="style.css" />
</head>
<body>
{body_html}
</body>
</html>
"""

(staging_dir / "combined.html").write_text(combined_html, encoding="utf-8")
print(
    f"    Staged {len(staged_cache)} media assets into {assets_dir.name}/ "
    f"and assembled {len(rendered_chapters)} HTML5 chapters."
)
PY

  echo "    Running weasyprint -> $PDF_OUTPUT..."
  local weasy_log="$staging_dir/weasyprint.log"
  weasyprint "$staging_dir/combined.html" "$PDF_OUTPUT" 2>"$weasy_log"

  if [ -s "$weasy_log" ]; then
    echo "    WeasyPrint stderr output:" >&2
    cat "$weasy_log" >&2
    if grep -qiE "WARNING|ERROR" "$weasy_log"; then
      echo "ERROR: WeasyPrint emitted layout warnings/errors; failing PDF build." >&2
      exit 1
    fi
  fi

  if [ ! -s "$PDF_OUTPUT" ]; then
    echo "ERROR: PDF output missing or empty: $PDF_OUTPUT" >&2
    exit 1
  fi

  echo "    Verifying PDF layout (sparse/orphan page check via pdftotext)..."
  python3 - "$PDF_OUTPUT" <<'PY'
import re
import subprocess
import sys

pdf_path = sys.argv[1]
proc = subprocess.run(
    ["pdftotext", pdf_path, "-"],
    check=True,
    capture_output=True,
    text=True,
)
raw = proc.stdout
pages = raw.split("\f")
if raw.endswith("\f") and pages and pages[-1] == "":
    pages.pop()

footer_re = re.compile(r"^Page\s+\d+\s+of\s+\d+$")
sparse_pages: list[tuple[int, list[str]]] = []

for page_num, page_text in enumerate(pages, start=1):
    if page_num == 1:
        continue  # Cover page
    lines = [ln.strip() for ln in page_text.splitlines() if ln.strip()]
    non_footer = [ln for ln in lines if not footer_re.match(ln)]
    if 0 < len(non_footer) <= 4:
        sparse_pages.append((page_num, non_footer))

if sparse_pages:
    print(
        f"ERROR: detected {len(sparse_pages)} sparse/orphan non-cover page(s) (1-4 non-footer lines):",
        file=sys.stderr,
    )
    for page_num, non_footer in sparse_pages:
        preview = " | ".join(non_footer)
        print(f"  - Page {page_num} ({len(non_footer)} lines): {preview}", file=sys.stderr)
    sys.exit(1)

print(f"    Orphan-page check OK: {len(pages)} pages scanned, 0 sparse/orphan non-cover pages.")
PY

  local pdf_size pdf_pages="unknown"
  pdf_size="$(du -h "$PDF_OUTPUT" | awk '{print $1}')"
  if command -v pdfinfo >/dev/null 2>&1; then
    pdf_pages="$(pdfinfo "$PDF_OUTPUT" 2>/dev/null | awk '/^Pages:/ {print $2}' || echo "unknown")"
  fi
  echo "    PDF OK: $PDF_OUTPUT ($pdf_size, $pdf_pages pages, 0 WeasyPrint warnings, 0 orphan pages)."

  rm -rf "$staging_dir"
  trap - EXIT
}

cmd_check() {
  echo "==> [check] Running documentation integrity, glyph, and privacy checks..."
  require_cmd python3

  python3 - "$REPO_ROOT" <<'PY'
import os
import re
import sys
from pathlib import Path
from urllib.parse import unquote

repo_root = Path(sys.argv[1]).resolve()
errors: list[str] = []
notes: list[str] = []

# Collect markdown files: README.md and docs/**/*.md
md_files: list[Path] = []
readme = repo_root / "README.md"
if readme.is_file():
    md_files.append(readme)
docs_root = repo_root / "docs"
if docs_root.is_dir():
    md_files.extend(sorted(docs_root.rglob("*.md")))

# Regexes for markdown links/images and HTML src/href
md_link_re = re.compile(r'!?\[[^\]]*\]\(([^)]+)\)')
html_ref_re = re.compile(r'(?:src|href)=["\']([^"\']+)["\']', re.IGNORECASE)
inline_code_re = re.compile(r'`[^`]*`')

def check_links_and_glyphs(md_path: Path) -> None:
    rel_md = md_path.relative_to(repo_root).as_posix()
    text = md_path.read_text(encoding="utf-8", errors="replace")
    lines = text.splitlines()

    # Check 2: Zero Unicode U+2194 arrows anywhere in README.md and docs/**/*.md
    for lineno, line in enumerate(lines, start=1):
        if "\u2194" in line:
            errors.append(
                f"[U+2194] {rel_md}:{lineno}: forbidden Unicode bidirectional arrow found; use '<->' or '/'"
            )

    # Check 1: Zero broken relative file/image links (ignoring fenced code blocks & inline code)
    in_fence = False
    fence_marker = ""
    for lineno, line in enumerate(lines, start=1):
        stripped = line.lstrip()
        if not in_fence and (stripped.startswith("```") or stripped.startswith("~~~")):
            in_fence = True
            fence_marker = stripped[:3]
            continue
        if in_fence and stripped.startswith(fence_marker):
            in_fence = False
            fence_marker = ""
            continue
        if in_fence:
            continue

        scan_line = inline_code_re.sub("", line)
        targets = []
        for m in md_link_re.finditer(scan_line):
            targets.append(m.group(1))
        for m in html_ref_re.finditer(scan_line):
            targets.append(m.group(1))

        for raw_target in targets:
            target = raw_target.strip()
            if target.startswith("<") and target.endswith(">"):
                target = target[1:-1].strip()
            # Strip optional markdown title
            m_title = re.match(r'^(\S+)\s+["\'].*["\']$', target)
            if m_title:
                target = m_title.group(1)

            if not target or target.startswith("#"):
                continue
            if re.match(r"^(https?://|mailto:|tel:|data:|vscode://|file://)", target, re.IGNORECASE):
                continue

            path_only = unquote(target.split("#", 1)[0].split("?", 1)[0])
            if not path_only:
                continue

            resolved = (md_path.parent / path_only).resolve()
            if resolved.exists():
                continue

            # Allow generated PDF build artifact under docs/dist/*.pdf when check runs pre-pdf
            try:
                rel_target = resolved.relative_to(repo_root).as_posix()
            except ValueError:
                rel_target = str(resolved)

            if rel_target.startswith("docs/dist/") and rel_target.endswith(".pdf"):
                notes.append(
                    f"[NOTE] {rel_md}:{lineno}: generated PDF link '{target}' not yet built (run 'scripts/build-docs.sh pdf')."
                )
                continue

            errors.append(
                f"[BROKEN LINK] {rel_md}:{lineno}: '{target}' -> missing '{rel_target}'"
            )

for md_file in md_files:
    check_links_and_glyphs(md_file)

# Check 3: Zero private path leaks across README.md, docs/, plugin/, src/, scripts/build-docs.sh
# Construct forbidden literals dynamically so this script never contains raw private paths.
forbidden_patterns = [
    ("/" + "Users" + "/", "macOS user path leak"),
    ("/" + "home" + "/", "Linux user path leak"),
    ("C:" + "\\" + "Users" + "\\", "Windows user path leak"),
]

binary_exts = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".pdf",
    ".woff", ".woff2", ".ttf", ".eot", ".vsix", ".zip", ".gz", ".tar",
}

scan_targets: list[Path] = []
if readme.is_file():
    scan_targets.append(readme)
build_script = repo_root / "scripts" / "build-docs.sh"
if build_script.is_file():
    scan_targets.append(build_script)

for dir_name in ("docs", "plugin", "src"):
    d = repo_root / dir_name
    if d.is_dir():
        for p in sorted(d.rglob("*")):
            if p.is_file() and p.suffix.lower() not in binary_exts:
                scan_targets.append(p)

for path in scan_targets:
    rel_p = path.relative_to(repo_root).as_posix()
    try:
        content = path.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        continue
    for lineno, line in enumerate(content.splitlines(), start=1):
        for literal, label in forbidden_patterns:
            if literal in line:
                errors.append(
                    f"[PRIVACY LEAK] {rel_p}:{lineno}: {label} detected"
                )

for note in notes:
    print(f"    {note}")

if errors:
    for err in errors:
        print(f"FAIL: {err}", file=sys.stderr)
    print(f"Check FAILED with {len(errors)} issue(s).", file=sys.stderr)
    sys.exit(1)

print(
    f"    Check OK: {len(md_files)} markdown files (links + U+2194), "
    f"{len(scan_targets)} files scanned for private path leaks."
)
PY

  echo "==> [check] Checking architecture status summary freshness..."
  (cd "$REPO_ROOT" && python3 "$REPO_ROOT/scripts/generate_status_summary.py" --check)

  echo "==> [check] Running Tier-L architecture drift & fitness verifier..."
  (cd "$REPO_ROOT" && python3 "$REPO_ROOT/scripts/verify_architecture_drift.py")

  if [ -f "$REPO_ROOT/tests/test_architecture_drift.py" ]; then
    echo "==> [check] Running architecture drift unit tests..."
    (cd "$REPO_ROOT" && python3 -m unittest "$REPO_ROOT/tests/test_architecture_drift.py")
  else
    echo "    Skipping tests/test_architecture_drift.py (not present in this tree)."
  fi
}

cmd_check_publish() {
  local target_dir="${1:-$REPO_ROOT/publish}"
  echo "==> [check-publish] Auditing public airlock tree: $target_dir"
  require_cmd python3

  python3 - "$target_dir" <<'PY'
import sys
from pathlib import Path

root = Path(sys.argv[1]).resolve()
if not root.is_dir():
    print(f"FAIL: publish directory does not exist: {root}", file=sys.stderr)
    sys.exit(1)

errors: list[str] = []

forbidden_dirs = {".arjan", ".logs", "openspec", ".vscode-test"}
for dname in forbidden_dirs:
    if (root / dname).exists():
        errors.append(f"[EXCLUDED DIR] forbidden private directory present in publish/: {dname}")

forbidden_patterns = [
    ("/" + "Users" + "/", "macOS user path leak"),
    ("/" + "home" + "/", "Linux user path leak"),
    ("C:" + "\\" + "Users" + "\\", "Windows user path leak"),
]

binary_exts = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".pdf",
    ".woff", ".woff2", ".ttf", ".eot", ".vsix", ".zip", ".gz", ".tar",
}

scanned = 0
for p in sorted(root.rglob("*")):
    if ".git" in p.parts or "node_modules" in p.parts:
        continue
    if p.is_file():
        if p.name.startswith("._"):
            errors.append(f"[APPLEDOUBLE] macOS metadata file present: {p.relative_to(root)}")
            continue
        if p.suffix.lower() in binary_exts:
            continue
        scanned += 1
        rel_p = p.relative_to(root).as_posix()
        try:
            text = p.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        for lineno, line in enumerate(text.splitlines(), start=1):
            for literal, label in forbidden_patterns:
                if literal in line:
                    errors.append(f"[PRIVACY LEAK] publish/{rel_p}:{lineno}: {label} detected")

if errors:
    for err in errors:
        print(f"FAIL: {err}", file=sys.stderr)
    print(f"Publish airlock audit FAILED with {len(errors)} issue(s).", file=sys.stderr)
    sys.exit(1)

print(f"    Publish airlock OK: {scanned} text/SVG/XML/code files scanned with 0 privacy or excluded-dir leaks.")
PY
}

main() {
  local subcmd="${1:-all}"
  case "$subcmd" in
    diagrams)
      cmd_diagrams
      ;;
    pdf)
      cmd_pdf
      ;;
    check)
      cmd_check
      ;;
    check-publish)
      cmd_check_publish "${2:-$REPO_ROOT/publish}"
      ;;
    all)
      cmd_diagrams
      cmd_pdf
      cmd_check
      ;;
    -h|--help|help)
      usage
      ;;
    *)
      echo "ERROR: unknown subcommand '$subcmd'" >&2
      usage >&2
      exit 1
      ;;
  esac
}

main "$@"
