#!/usr/bin/env python3
"""Inject flow-data.json into template.html -> index.html (single self-contained file)."""
from pathlib import Path

HERE = Path(__file__).resolve().parent
tpl = (HERE / "template.html").read_text(encoding="utf-8")
data = (HERE / "flow-data.json").read_text(encoding="utf-8").replace("</", "<\\/")
out = tpl.replace("/*__DATA__*/null", data)
(HERE / "index.html").write_text(out, encoding="utf-8")
print("wrote", HERE / "index.html", len(out), "chars")
