#!/usr/bin/env python3
"""
Layer-5 Architecture Drift & Fitness Function Validator.

Validates:
  1. MADR 4.0 compliance (including Re-Check / Invalidation Triggers) & ADR index registration.
  2. ArchiMate 3.2 Open Exchange XML purity, non-overlapping sibling view nodes, mandatory
     maintenance properties, dotfile-safe semantic repo_path resolution, adr_refs resolution,
     and verification_gate Make/script resolution.
  3. Executable JSON Schema contracts (Draft 2020-12) and strict _MISSING-sentinel validation
     of plugin/sidecars/resumer/sidecar.json and plugin/plugin.json.
  4. Pure-vector SVG hygiene (<svg root, positive viewBox/dimensions, zero <foreignObject>,
     zero U+2194) and PlantUML (.puml -> .svg) title/styling/companion parity.
  5. Relative Markdown link integrity across README.md and docs/**/*.md, zero U+2194 arrows,
     zero private workstation path leaks, and zero RFC 1918 lab IPs in docs/architecture/.
  6. Clean-room-aware live parity (OpenSpec Purpose TBD check when openspec/ exists, and
     deterministic docs/architecture/status-summary.md parity via generate_status_summary.py).
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import re
import shlex
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple
from urllib.parse import unquote

ARCHIMATE_NS = "http://www.opengroup.org/xsd/archimate/3.0/"
XSI_NS = "http://www.w3.org/2001/XMLSchema-instance"
XML_NS = "http://www.w3.org/XML/1998/namespace"
ALLOWED_XML_NS = {ARCHIMATE_NS, XSI_NS, XML_NS}
DRAFT_2020_12 = "https://json-schema.org/draft/2020-12/schema"

# Distinct sentinel so missing keys are never conflated with JSON null (None).
_MISSING = object()

REQUIRED_MADR_PATTERNS: Sequence[Tuple[str, str]] = (
    (
        "Status metadata",
        r"(?im)^\s*(?:-\s*\*\*Status\*\*\s*:|\*\*Status:\*\*|\|\s*Status\s*\||-\s*Status:|status\s*:)",
    ),
    ("Context and Problem Statement", r"(?im)^##\s+Context and Problem Statement\b"),
    ("Decision Drivers", r"(?im)^##\s+Decision Drivers\b"),
    ("Considered Options", r"(?im)^##\s+Considered Options\b"),
    ("Decision Outcome", r"(?im)^##\s+Decision Outcome\b"),
    ("Consequences", r"(?im)^##+\s+(?:Consequences|Positive Consequences)\b"),
    ("Re-Check / Invalidation Triggers", r"(?im)^##\s+Re-Check\s*/\s*Invalidation Triggers\b"),
)

MANDATORY_ARCHIMATE_PROPS = (
    "repo_path",
    "owner_role",
    "adr_refs",
    "lifecycle_scope",
    "verification_gate",
)

CORE_ARCHIMATE_ELEMENT_TYPES = {
    "ApplicationComponent",
    "ApplicationInterface",
    "DataObject",
    "Node",
    "SystemSoftware",
    "WorkPackage",
}

RFC1918_RE = re.compile(
    r"\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})\b"
)

BINARY_EXTS = {
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".ico",
    ".pdf",
    ".woff",
    ".woff2",
    ".ttf",
    ".eot",
    ".vsix",
    ".zip",
    ".gz",
    ".tar",
}


def _strip_ns(tag: str) -> str:
    return tag.split("}", 1)[1] if tag.startswith("{") and "}" in tag else tag


def _get_ns(tag: str) -> str:
    return tag[1:].split("}", 1)[0] if tag.startswith("{") and "}" in tag else ""


def normalize_rel_path(rel_path: str) -> str:
    """Strip leading './' and '/' without corrupting dotfiles such as '.gitignore'."""
    norm = rel_path.replace("\\", "/")
    while norm.startswith("./"):
        norm = norm[2:]
    return norm.lstrip("/")


def _boxes_overlap(a: Tuple[int, int, int, int], b: Tuple[int, int, int, int]) -> bool:
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    return not (ax + aw <= bx or bx + bw <= ax or ay + ah <= by or by + bh <= ay)


def _parse_makefile_targets(makefile_path: Path) -> Set[str]:
    if not makefile_path.is_file():
        return set()
    text = makefile_path.read_text(encoding="utf-8", errors="ignore")
    return set(re.findall(r"(?m)^([A-Za-z0-9_.-]+)\s*:(?!=)", text))


def _load_status_summary_module():
    script_path = Path(__file__).resolve().parent / "generate_status_summary.py"
    spec = importlib.util.spec_from_file_location("generate_status_summary", script_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load {script_path}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _resolve_local_ref(root_schema: Dict[str, Any], ref: str) -> Dict[str, Any]:
    if not ref.startswith("#/"):
        raise ValueError(f"Unsupported non-local $ref: {ref}")
    cur: Any = root_schema
    for part in ref[2:].split("/"):
        key = part.replace("~1", "/").replace("~0", "~")
        if not isinstance(cur, dict) or key not in cur:
            raise ValueError(f"Unresolvable $ref: {ref}")
        cur = cur[key]
    if not isinstance(cur, dict):
        raise ValueError(f"$ref did not resolve to object schema: {ref}")
    return cur


def _matches_json_type(val: Any, expected: str) -> bool:
    if expected == "null":
        return val is None
    if expected == "boolean":
        return isinstance(val, bool)
    if expected == "integer":
        return isinstance(val, int) and not isinstance(val, bool)
    if expected == "number":
        return isinstance(val, (int, float)) and not isinstance(val, bool)
    if expected == "string":
        return isinstance(val, str)
    if expected == "array":
        return isinstance(val, list)
    if expected == "object":
        return isinstance(val, dict)
    return False


def _json_type_label(val: Any) -> str:
    if val is _MISSING:
        return "missing"
    if val is None:
        return "null"
    if isinstance(val, bool):
        return "boolean"
    if isinstance(val, int):
        return "integer"
    if isinstance(val, float):
        return "number"
    if isinstance(val, str):
        return "string"
    if isinstance(val, list):
        return "array"
    if isinstance(val, dict):
        return "object"
    return type(val).__name__


def validate_json_schema(
    value: Any,
    schema: Dict[str, Any],
    root_schema: Optional[Dict[str, Any]] = None,
    instance_path: str = "$",
) -> List[str]:
    """Strict Draft 2020-12 subset validator using _MISSING sentinel to separate missing keys from null."""
    root = root_schema if root_schema is not None else schema
    eff = _resolve_local_ref(root, schema["$ref"]) if "$ref" in schema else schema
    errors: List[str] = []

    if value is _MISSING:
        return [f"{instance_path}: missing required value"]

    expected_type = eff.get("type")
    if expected_type is not None:
        allowed = expected_type if isinstance(expected_type, list) else [expected_type]
        if not any(_matches_json_type(value, t) for t in allowed):
            errors.append(
                f"{instance_path}: expected type {'|'.join(allowed)}, got {_json_type_label(value)}"
            )
            return errors

    if "enum" in eff and value not in eff["enum"]:
        errors.append(f"{instance_path}: value {value!r} not in enum {eff['enum']!r}")

    if isinstance(value, str) and "minLength" in eff:
        if len(value) < eff["minLength"]:
            errors.append(
                f"{instance_path}: string length {len(value)} < minLength {eff['minLength']}"
            )

    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if "minimum" in eff and value < eff["minimum"]:
            errors.append(f"{instance_path}: value {value} < minimum {eff['minimum']}")
        if "maximum" in eff and value > eff["maximum"]:
            errors.append(f"{instance_path}: value {value} > maximum {eff['maximum']}")

    if isinstance(value, list):
        if "minItems" in eff and len(value) < eff["minItems"]:
            errors.append(
                f"{instance_path}: array length {len(value)} < minItems {eff['minItems']}"
            )
        if "items" in eff:
            for idx, item in enumerate(value):
                errors.extend(
                    validate_json_schema(item, eff["items"], root, f"{instance_path}[{idx}]")
                )

    if isinstance(value, dict):
        for req_key in eff.get("required", []):
            raw_val = value.get(req_key, _MISSING)
            if raw_val is _MISSING:
                errors.append(f"{instance_path}: missing required property '{req_key}'")

        props = eff.get("properties", {})
        addl = eff.get("additionalProperties", True)
        for key, prop_val in value.items():
            if key in props:
                errors.extend(
                    validate_json_schema(prop_val, props[key], root, f"{instance_path}.{key}")
                )
            elif addl is False:
                errors.append(f"{instance_path}: unexpected additional property '{key}'")
            elif isinstance(addl, dict):
                errors.extend(
                    validate_json_schema(prop_val, addl, root, f"{instance_path}.{key}")
                )

    return errors


def check_adrs(repo_root: Path) -> List[str]:
    errors: List[str] = []
    adr_dir = repo_root / "docs" / "architecture" / "adrs"
    if not adr_dir.is_dir():
        return [f"[ADR] Missing ADR directory: {adr_dir.relative_to(repo_root).as_posix()}"]

    adr_files = sorted(adr_dir.glob("ADR-*.md"))
    if not adr_files:
        return ["[ADR] No ADR-*.md files found in docs/architecture/adrs/"]

    readme = adr_dir / "README.md"
    if not readme.is_file():
        errors.append("[ADR] Missing ADR index: docs/architecture/adrs/README.md")
        readme_text = ""
    else:
        readme_text = readme.read_text(encoding="utf-8", errors="replace")

    for adr in adr_files:
        rel = adr.relative_to(repo_root).as_posix()
        txt = adr.read_text(encoding="utf-8", errors="replace")
        for label, pattern in REQUIRED_MADR_PATTERNS:
            if not re.search(pattern, txt):
                errors.append(f"[ADR] {rel}: missing required MADR 4.0 section: {label}")
        if readme_text and adr.name not in readme_text:
            errors.append(f"[ADR] docs/architecture/adrs/README.md: unregistered ADR '{adr.name}'")

    return errors


def _validate_verification_gate(
    xml_rel: str,
    eid: str,
    gate_val: str,
    repo_root: Path,
    make_targets: Set[str],
) -> List[str]:
    errors: List[str] = []
    subcommands = [
        part.strip()
        for part in re.split(r"\s*(?:&&|\|\||;)\s*", gate_val)
        if part.strip()
    ]
    for cmd in subcommands:
        try:
            tokens = shlex.split(cmd)
        except ValueError:
            tokens = cmd.split()
        idx = 0
        while idx < len(tokens) and re.match(r"^[A-Za-z_][A-Za-z0-9_]*=.*", tokens[idx]):
            idx += 1
        if idx >= len(tokens):
            continue
        exe = tokens[idx]
        args = tokens[idx + 1 :]
        if exe == "make" and make_targets:
            i = 0
            while i < len(args):
                tok = args[i]
                if tok in ("-f", "-C", "--file", "--directory", "-j"):
                    i += 2
                    continue
                if tok.startswith("-") or "=" in tok:
                    i += 1
                    continue
                if tok not in make_targets:
                    errors.append(
                        f"[ARCHIMATE] {xml_rel}: element '{eid}' verification_gate cites unknown Make target '{tok}'"
                    )
                i += 1
            continue

        script_path: Optional[str] = None
        if exe in ("python3", "python"):
            for tok in args:
                if tok in ("-m", "-c"):
                    break
                if tok.startswith("-"):
                    continue
                script_path = tok
                break
        elif exe.startswith("./"):
            script_path = exe[2:]

        if script_path is not None:
            norm_script = normalize_rel_path(script_path)
            if not (repo_root / norm_script).is_file():
                errors.append(
                    f"[ARCHIMATE] {xml_rel}: element '{eid}' verification_gate cites missing script '{script_path}'"
                )
    return errors


def check_archimate_xml(repo_root: Path) -> List[str]:
    errors: List[str] = []
    arch_dir = repo_root / "docs" / "architecture"
    if not arch_dir.is_dir():
        return ["[ARCHIMATE] Missing docs/architecture/ directory"]

    xml_files = sorted(arch_dir.rglob("*.xml"))
    if not xml_files:
        return ["[ARCHIMATE] No ArchiMate XML models found under docs/architecture/"]

    adr_dir = arch_dir / "adrs"
    existing_adr_ids: Set[str] = set()
    if adr_dir.is_dir():
        for adr_file in adr_dir.glob("ADR-*.md"):
            m_adr = re.match(r"^(ADR-\d{3})\b", adr_file.name)
            if m_adr:
                existing_adr_ids.add(m_adr.group(1))

    make_targets = _parse_makefile_targets(repo_root / "Makefile")

    for xml_path in xml_files:
        xml_rel = xml_path.relative_to(repo_root).as_posix()
        try:
            root = ET.parse(xml_path).getroot()
        except ET.ParseError as exc:
            errors.append(f"[ARCHIMATE] {xml_rel}: XML parse error: {exc}")
            continue

        if _get_ns(root.tag) != ARCHIMATE_NS or _strip_ns(root.tag) != "model":
            errors.append(f"[ARCHIMATE] {xml_rel}: root must be {{{ARCHIMATE_NS}}}model")
            continue

        for elem in root.iter():
            ns_uri = _get_ns(elem.tag)
            if ns_uri and ns_uri not in ALLOWED_XML_NS:
                errors.append(
                    f"[ARCHIMATE] {xml_rel}: proprietary XML namespace '{ns_uri}' on <{_strip_ns(elem.tag)}>"
                )
            for attr in elem.attrib:
                ans = _get_ns(attr)
                if ans and ans not in ALLOWED_XML_NS:
                    errors.append(
                        f"[ARCHIMATE] {xml_rel}: proprietary attribute namespace '{ans}'"
                    )

        ns = {"a": ARCHIMATE_NS}
        prop_defs = {
            pd.attrib.get("identifier", ""): (
                pd.findtext("a:name", default="", namespaces=ns) or ""
            ).strip()
            for pd in root.findall("./a:propertyDefinitions/a:propertyDefinition", ns)
        }
        enforce_mandatory = all(p in prop_defs.values() for p in MANDATORY_ARCHIMATE_PROPS)

        el_ids: Set[str] = set()
        for el in root.findall("./a:elements/a:element", ns):
            eid = el.attrib.get("identifier", "")
            el_type = el.attrib.get(f"{{{XSI_NS}}}type", "")
            if not eid:
                errors.append(f"[ARCHIMATE] {xml_rel}: <element> missing identifier")
                continue
            if eid in el_ids:
                errors.append(f"[ARCHIMATE] {xml_rel}: duplicate element identifier '{eid}'")
            el_ids.add(eid)

            present_props: Dict[str, str] = {}
            for prop in el.findall("./a:properties/a:property", ns):
                pref = prop.attrib.get("propertyDefinitionRef", "")
                if pref not in prop_defs:
                    errors.append(
                        f"[ARCHIMATE] {xml_rel}: element '{eid}' references unknown propertyDefinitionRef '{pref}'"
                    )
                    continue
                pname = prop_defs[pref]
                pval = (prop.findtext("a:value", default="", namespaces=ns) or "").strip()
                present_props[pname] = pval

                if pname == "repo_path" and pval:
                    for token in [t.strip() for t in re.split(r"[;,]", pval) if t.strip()]:
                        if any(ch in token for ch in ("*", " ", "(")) or token.lower() in (
                            "n/a",
                            "external",
                            "none",
                        ):
                            continue
                        norm_token = normalize_rel_path(token).rstrip("/")
                        if not norm_token:
                            continue
                        candidate = (repo_root / norm_token).resolve()
                        if not candidate.exists():
                            errors.append(
                                f"[ARCHIMATE] {xml_rel}: element '{eid}' repo_path '{token}' does not exist"
                            )

                if pname == "adr_refs" and existing_adr_ids and pval:
                    for adr_id in re.findall(r"\bADR-\d{3}\b", pval):
                        if adr_id not in existing_adr_ids:
                            errors.append(
                                f"[ARCHIMATE] {xml_rel}: element '{eid}' adr_refs cites missing '{adr_id}'"
                            )

                if pname == "verification_gate" and pval:
                    errors.extend(
                        _validate_verification_gate(xml_rel, eid, pval, repo_root, make_targets)
                    )

            if enforce_mandatory and el_type in CORE_ARCHIMATE_ELEMENT_TYPES:
                for req_prop in MANDATORY_ARCHIMATE_PROPS:
                    if not present_props.get(req_prop, "").strip():
                        errors.append(
                            f"[ARCHIMATE] {xml_rel}: core {el_type} '{eid}' missing mandatory property '{req_prop}'"
                        )

        rel_ids: Set[str] = set()
        rel_endpoints: Dict[str, Tuple[str, str]] = {}
        for rel in root.findall("./a:relationships/a:relationship", ns):
            rid = rel.attrib.get("identifier", "")
            src = rel.attrib.get("source", "")
            tgt = rel.attrib.get("target", "")
            if not rid:
                errors.append(f"[ARCHIMATE] {xml_rel}: <relationship> missing identifier")
                continue
            if rid in rel_ids:
                errors.append(f"[ARCHIMATE] {xml_rel}: duplicate relationship identifier '{rid}'")
            rel_ids.add(rid)
            rel_endpoints[rid] = (src, tgt)

        valid_rel_endpoints = el_ids | rel_ids
        for rid, (src, tgt) in rel_endpoints.items():
            if src not in valid_rel_endpoints:
                errors.append(
                    f"[ARCHIMATE] {xml_rel}: relationship '{rid}' has dangling source '{src}'"
                )
            if tgt not in valid_rel_endpoints:
                errors.append(
                    f"[ARCHIMATE] {xml_rel}: relationship '{rid}' has dangling target '{tgt}'"
                )

        view_ids: Set[str] = set()
        for view in root.findall("./a:views/a:diagrams/a:view", ns):
            vid = view.attrib.get("identifier", "")
            if not vid:
                errors.append(f"[ARCHIMATE] {xml_rel}: <view> missing identifier")
                continue
            if vid in view_ids:
                errors.append(f"[ARCHIMATE] {xml_rel}: duplicate view identifier '{vid}'")
            view_ids.add(vid)

            view_nodes: Set[str] = set()
            view_node_elements: Dict[str, str] = {}

            def check_nodes(parent: ET.Element) -> None:
                boxes: List[Tuple[str, Tuple[int, int, int, int]]] = []
                for node in parent.findall("./a:node", ns):
                    nid = node.attrib.get("identifier", "")
                    eref = node.attrib.get("elementRef", "")
                    if nid:
                        view_nodes.add(nid)
                        if eref:
                            view_node_elements[nid] = eref
                    if eref and eref not in el_ids:
                        errors.append(
                            f"[ARCHIMATE] {xml_rel}: view '{vid}' node '{nid}' has dangling elementRef '{eref}'"
                        )
                    try:
                        box = (
                            int(node.attrib["x"]),
                            int(node.attrib["y"]),
                            int(node.attrib["w"]),
                            int(node.attrib["h"]),
                        )
                        if box[2] <= 0 or box[3] <= 0:
                            errors.append(
                                f"[ARCHIMATE] {xml_rel}: view '{vid}' node '{nid}' has non-positive bounds"
                            )
                        else:
                            for oid, obox in boxes:
                                if _boxes_overlap(box, obox):
                                    errors.append(
                                        f"[ARCHIMATE] {xml_rel}: view '{vid}' overlapping sibling nodes '{oid}' and '{nid}'"
                                    )
                            boxes.append((nid, box))
                    except (KeyError, ValueError):
                        errors.append(
                            f"[ARCHIMATE] {xml_rel}: view '{vid}' node '{nid}' missing integer x/y/w/h"
                        )
                    check_nodes(node)

            check_nodes(view)

            for conn in view.findall("./a:connection", ns):
                cid = conn.attrib.get("identifier", "<unnamed>")
                rref = conn.attrib.get("relationshipRef", "")
                csrc = conn.attrib.get("source", "")
                ctgt = conn.attrib.get("target", "")
                if rref and rref not in rel_ids:
                    errors.append(
                        f"[ARCHIMATE] {xml_rel}: view '{vid}' connection '{cid}' has dangling relationshipRef '{rref}'"
                    )
                if csrc not in view_nodes or ctgt not in view_nodes:
                    errors.append(
                        f"[ARCHIMATE] {xml_rel}: view '{vid}' connection '{cid}' references unknown view node"
                    )
                elif rref and rref in rel_endpoints:
                    rel_src, rel_tgt = rel_endpoints[rref]
                    nsrc = view_node_elements.get(csrc)
                    ntgt = view_node_elements.get(ctgt)
                    if nsrc and nsrc != rel_src:
                        errors.append(
                            f"[ARCHIMATE] {xml_rel}: view '{vid}' connection '{cid}' source '{nsrc}' != relationship '{rref}' source '{rel_src}'"
                        )
                    if ntgt and ntgt != rel_tgt:
                        errors.append(
                            f"[ARCHIMATE] {xml_rel}: view '{vid}' connection '{cid}' target '{ntgt}' != relationship '{rref}' target '{rel_tgt}'"
                        )

        all_known_ids = el_ids | rel_ids | view_ids
        for item in root.findall(".//a:organizations//a:item", ns):
            iref = item.attrib.get("identifierRef")
            if iref and iref not in all_known_ids:
                errors.append(
                    f"[ARCHIMATE] {xml_rel}: organization <item> references unknown identifierRef '{iref}'"
                )

    return errors


def check_contracts_and_manifests(repo_root: Path) -> List[str]:
    errors: List[str] = []
    contracts_dir = repo_root / "docs" / "architecture" / "contracts"
    required_schemas = ("config.schema.json", "state.schema.json", "sidecar.schema.json")
    loaded_schemas: Dict[str, Dict[str, Any]] = {}

    for schema_name in required_schemas:
        schema_path = contracts_dir / schema_name
        if not schema_path.is_file():
            errors.append(
                f"[CONTRACT] Missing required schema: docs/architecture/contracts/{schema_name}"
            )
            continue
        try:
            data = json.loads(schema_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            errors.append(
                f"[CONTRACT] Invalid JSON in docs/architecture/contracts/{schema_name}: {exc}"
            )
            continue
        if not isinstance(data, dict) or data.get("$schema") != DRAFT_2020_12:
            errors.append(
                f"[CONTRACT] docs/architecture/contracts/{schema_name}: must declare '$schema': '{DRAFT_2020_12}'"
            )
            continue
        loaded_schemas[schema_name] = data

    sidecar_path = repo_root / "plugin" / "sidecars" / "resumer" / "sidecar.json"
    if not sidecar_path.is_file():
        errors.append("[CONTRACT] Missing manifest: plugin/sidecars/resumer/sidecar.json")
    elif "sidecar.schema.json" in loaded_schemas:
        try:
            sidecar_data = json.loads(sidecar_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            errors.append(f"[CONTRACT] Invalid JSON in plugin/sidecars/resumer/sidecar.json: {exc}")
        else:
            for verr in validate_json_schema(sidecar_data, loaded_schemas["sidecar.schema.json"]):
                errors.append(f"[CONTRACT] plugin/sidecars/resumer/sidecar.json: {verr}")

    plugin_path = repo_root / "plugin" / "plugin.json"
    if not plugin_path.is_file():
        errors.append("[CONTRACT] Missing manifest: plugin/plugin.json")
    else:
        try:
            plugin_data = json.loads(plugin_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            errors.append(f"[CONTRACT] Invalid JSON in plugin/plugin.json: {exc}")
        else:
            if not isinstance(plugin_data, dict):
                errors.append("[CONTRACT] plugin/plugin.json: root must be a JSON object")
            else:
                for field in ("name", "displayName", "version", "description", "logo"):
                    val = plugin_data.get(field, _MISSING)
                    if val is _MISSING:
                        errors.append(
                            f"[CONTRACT] plugin/plugin.json: missing required property '{field}'"
                        )
                    elif not isinstance(val, str) or not val.strip():
                        errors.append(
                            f"[CONTRACT] plugin/plugin.json: '{field}' must be a non-empty string (got {_json_type_label(val)})"
                        )
                logo_val = plugin_data.get("logo", _MISSING)
                if isinstance(logo_val, str) and logo_val.strip():
                    logo_target = (plugin_path.parent / normalize_rel_path(logo_val)).resolve()
                    if not logo_target.is_file():
                        errors.append(
                            f"[CONTRACT] plugin/plugin.json: logo '{logo_val}' not found on disk"
                        )

    return errors


def _svg_has_positive_dimensions(svg_tag: str) -> bool:
    vb_match = re.search(
        r'\bviewBox\s*=\s*["\']\s*([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s*["\']',
        svg_tag,
        flags=re.IGNORECASE,
    )
    if vb_match:
        try:
            w = float(vb_match.group(3))
            h = float(vb_match.group(4))
            return w > 0 and h > 0
        except ValueError:
            return False

    w_match = re.search(r'\bwidth\s*=\s*["\']\s*([0-9]+(?:\.[0-9]+)?)', svg_tag, flags=re.IGNORECASE)
    h_match = re.search(r'\bheight\s*=\s*["\']\s*([0-9]+(?:\.[0-9]+)?)', svg_tag, flags=re.IGNORECASE)
    if w_match and h_match:
        try:
            return float(w_match.group(1)) > 0 and float(h_match.group(1)) > 0
        except ValueError:
            return False
    return False


def check_svgs_and_puml(repo_root: Path) -> List[str]:
    errors: List[str] = []
    arch_dir = repo_root / "docs" / "architecture"
    if not arch_dir.is_dir():
        return []

    for puml in sorted(arch_dir.rglob("*.puml")):
        rel = puml.relative_to(repo_root).as_posix()
        svg = puml.with_suffix(".svg")
        if not svg.is_file():
            errors.append(f"[PUML] {rel}: missing companion rendered SVG '{svg.name}'")
        ptxt = puml.read_text(encoding="utf-8", errors="replace")
        if not re.search(r"(?im)^\s*title\b", ptxt):
            errors.append(f"[PUML] {rel}: missing diagram 'title'")
        if not re.search(
            r"(?i)(skinparam\s+defaultFontName|!include\s+<C4/|!include\s+<archimate/)",
            ptxt,
        ):
            errors.append(
                f"[PUML] {rel}: missing explicit typography/theme styling ('skinparam defaultFontName' or C4/ArchiMate include)"
            )

    for svg in sorted(arch_dir.rglob("*.svg")):
        rel = svg.relative_to(repo_root).as_posix()
        stxt = svg.read_text(encoding="utf-8", errors="replace")
        svg_tag_match = re.search(r"<svg\b[^>]*>", stxt, flags=re.IGNORECASE | re.DOTALL)
        if not svg_tag_match:
            errors.append(f"[SVG] {rel}: missing <svg> root element")
        elif not _svg_has_positive_dimensions(svg_tag_match.group(0)):
            errors.append(f"[SVG] {rel}: missing positive viewBox or width/height dimensions")
        if "<foreignobject" in stxt.lower():
            errors.append(f"[SVG] {rel}: forbidden <foreignObject> tag detected")
        if "\u2194" in stxt:
            errors.append(f"[SVG] {rel}: forbidden Unicode U+2194 arrow detected")

    return errors


def check_markdown_links_and_privacy(repo_root: Path) -> Tuple[List[str], List[str]]:
    errors: List[str] = []
    notes: List[str] = []

    md_files: List[Path] = []
    readme = repo_root / "README.md"
    if readme.is_file():
        md_files.append(readme)
    docs_dir = repo_root / "docs"
    if docs_dir.is_dir():
        md_files.extend(sorted(docs_dir.rglob("*.md")))

    md_link_re = re.compile(r"!?\[[^\]]*\]\(([^)]+)\)")
    html_ref_re = re.compile(r'(?:src|href)=["\']([^"\']+)["\']', re.IGNORECASE)
    inline_code_re = re.compile(r"`[^`]*`")

    for md_path in md_files:
        rel_md = md_path.relative_to(repo_root).as_posix()
        lines = md_path.read_text(encoding="utf-8", errors="replace").splitlines()

        for lineno, line in enumerate(lines, start=1):
            if "\u2194" in line:
                errors.append(
                    f"[U+2194] {rel_md}:{lineno}: forbidden Unicode U+2194 arrow; use '<->' or '/'"
                )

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
            targets = [m.group(1) for m in md_link_re.finditer(scan_line)]
            targets.extend(m.group(1) for m in html_ref_re.finditer(scan_line))

            for raw_target in targets:
                target = raw_target.strip()
                if target.startswith("<") and target.endswith(">"):
                    target = target[1:-1].strip()
                m_title = re.match(r'^(\S+)\s+["\'].*["\']$', target)
                if m_title:
                    target = m_title.group(1)
                if not target or target.startswith("#"):
                    continue
                if re.match(
                    r"^(https?://|mailto:|tel:|data:|vscode://|file://)",
                    target,
                    re.IGNORECASE,
                ):
                    continue

                path_only = unquote(target.split("#", 1)[0].split("?", 1)[0])
                if not path_only:
                    continue

                if path_only.startswith("/"):
                    resolved = (repo_root / normalize_rel_path(path_only)).resolve()
                else:
                    resolved = (md_path.parent / path_only).resolve()

                if resolved.exists():
                    continue

                try:
                    rel_target = resolved.relative_to(repo_root).as_posix()
                except ValueError:
                    rel_target = str(resolved)

                if rel_target.startswith("docs/dist/") and rel_target.endswith(".pdf"):
                    notes.append(
                        f"[NOTE] {rel_md}:{lineno}: generated PDF link '{target}' not yet built"
                    )
                    continue

                errors.append(
                    f"[BROKEN LINK] {rel_md}:{lineno}: '{target}' -> missing '{rel_target}'"
                )

    # Construct private workstation path markers dynamically so this script
    # never embeds literal workstation paths that would trip privacy scanners.
    forbidden_paths = (
        ("/" + "Users" + "/", "macOS workstation path leak"),
        ("/" + "home" + "/", "Linux workstation path leak"),
        ("C:" + "\\" + "Users" + "\\", "Windows workstation path leak"),
    )

    scan_targets: List[Path] = []
    if readme.is_file():
        scan_targets.append(readme)
    for dir_name in ("docs", "plugin", "src", "scripts"):
        d = repo_root / dir_name
        if d.is_dir():
            for p in sorted(d.rglob("*")):
                if p.is_file() and p.suffix.lower() not in BINARY_EXTS:
                    scan_targets.append(p)

    for path in scan_targets:
        rel_p = path.relative_to(repo_root).as_posix()
        try:
            content = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        for lineno, line in enumerate(content.splitlines(), start=1):
            for literal, label in forbidden_paths:
                if literal in line:
                    errors.append(f"[PRIVACY] {rel_p}:{lineno}: {label} detected")

    # RFC 1918 private lab IP check in docs/architecture/
    arch_dir = repo_root / "docs" / "architecture"
    if arch_dir.is_dir():
        for p in sorted(arch_dir.rglob("*")):
            if p.is_file() and p.suffix.lower() in {".md", ".puml", ".svg", ".xml", ".d2"}:
                rel_p = p.relative_to(repo_root).as_posix()
                text = p.read_text(encoding="utf-8", errors="replace")
                m_ip = RFC1918_RE.search(text)
                if m_ip:
                    line_no = text.count("\n", 0, m_ip.start()) + 1
                    errors.append(
                        f"[RFC1918] {rel_p}:{line_no}: private RFC 1918 IP '{m_ip.group(0)}' detected"
                    )

    return errors, notes


def check_live_parity(repo_root: Path, *, skip_status_check: bool = False) -> List[str]:
    errors: List[str] = []

    openspec_specs = repo_root / "openspec" / "specs"
    if openspec_specs.is_dir():
        for spec_file in sorted(openspec_specs.glob("*/spec.md")):
            stxt = spec_file.read_text(encoding="utf-8", errors="replace")
            if re.search(r"(?im)^##\s+Purpose\s*\n+\s*TBD\b", stxt):
                rel = spec_file.relative_to(repo_root).as_posix()
                errors.append(f"[OPENSPEC] {rel}: unresolved 'TBD' placeholder under ## Purpose")

    if not skip_status_check:
        mod = _load_status_summary_module()
        ok, msg = mod.check_status_summary(repo_root)
        if not ok:
            errors.append(f"[STATUS] {msg}")

    return errors


def verify_repo(
    repo_root: Path, *, skip_status_check: bool = False
) -> Tuple[List[str], List[str]]:
    errors: List[str] = []
    notes: List[str] = []

    errors.extend(check_adrs(repo_root))
    errors.extend(check_archimate_xml(repo_root))
    errors.extend(check_contracts_and_manifests(repo_root))
    errors.extend(check_svgs_and_puml(repo_root))
    md_errors, md_notes = check_markdown_links_and_privacy(repo_root)
    errors.extend(md_errors)
    notes.extend(md_notes)
    errors.extend(check_live_parity(repo_root, skip_status_check=skip_status_check))

    return errors, notes


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Verify Tier-L architecture hygiene, contracts, ArchiMate traceability, and drift parity."
    )
    parser.add_argument(
        "--repo",
        type=Path,
        default=Path(__file__).resolve().parent.parent,
        help="Repository root path (default: auto-detected from script location).",
    )
    parser.add_argument(
        "--skip-status-check",
        action="store_true",
        help="Skip docs/architecture/status-summary.md parity verification.",
    )
    args = parser.parse_args(argv)
    repo_root = args.repo.resolve()

    errors, notes = verify_repo(repo_root, skip_status_check=args.skip_status_check)
    for note in notes:
        print(f"    {note}")

    if errors:
        for err in errors:
            print(f"FAIL: {err}", file=sys.stderr)
        print(f"Architecture drift check FAILED with {len(errors)} issue(s).", file=sys.stderr)
        return 1

    print(f"OK: Architecture drift verification passed with 0 errors ({repo_root.name}).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
