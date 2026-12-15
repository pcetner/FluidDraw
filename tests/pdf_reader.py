"""Check the painted page bounds in MuPDF and extract the searchable text."""
import json
import sys
from pathlib import Path

import pymupdf

source = Path(sys.argv[1])
doc = pymupdf.open(stream=sys.stdin.buffer.read(), filetype="pdf") if source.name == "-" else pymupdf.open(source)
assert doc.is_pdf and not doc.is_repaired, "The reader had to repair the PDF."
pages = []
for page in doc:
    bounds = page.rect + (-0.05, -0.05, 0.05, 0.05)
    for kind, coords in page.get_bboxlog():
        box = pymupdf.Rect(coords)
        if box.is_empty:
            continue
        assert bounds.contains(box), (source.name, page.number + 1, kind, coords)
    if "--png" in sys.argv:
        page.get_pixmap(dpi=120, alpha=False).save(source.with_name(f"{source.stem}-{page.number+1}.png"))
    pages.append(page.get_text())
print(json.dumps({"title": doc.metadata["title"], "date": doc.metadata["creationDate"], "pages": pages}))
