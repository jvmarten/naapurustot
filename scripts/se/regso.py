"""Which RegSOs the map needs records for.

A RegSO is SCB's larger statistical area, made of whole DeSOs: 3,363 of them, about the
size of a Finnish postal code in the cities. 1,698 consist of a single DeSO and are that
same ground; they keep the DeSO's record and code, so nothing is published twice under two
ids. Only the other 1,665 get records of their own (build_se_regso.py).
"""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
MULTI = 1665


def regso_members() -> dict[str, list[str]]:
    """{regso: [its DeSOs]} for every RegSO made of more than one DeSO, in code order."""
    by_regso = defaultdict(list)
    for deso, rec in json.loads((HERE / "deso_index.json").read_text()).items():
        by_regso[rec["regso"]].append(deso)
    out = {r: sorted(ds) for r, ds in sorted(by_regso.items()) if len(ds) > 1}
    if len(out) != MULTI:
        raise SystemExit(f"expected {MULTI} RegSOs of several DeSOs, got {len(out)}")
    return out
