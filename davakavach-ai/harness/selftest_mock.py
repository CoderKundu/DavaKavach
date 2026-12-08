"""Run the benchmark offline with synthetic provider and catalog fixtures."""

import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory

import providers
import run_bench
from selftest_fixtures import GROUND_TRUTH, fixture_index


def main():
    ground_truth = run_bench.load_gt(GROUND_TRUTH)

    def mock(path, _model, temperature=0):
        case = ground_truth[Path(path).name]
        verdict = {"ok": "ok", "reject_blurry": "blurry", "not_medical": "not_medical",
                   "reject_selfie": "selfie_or_person"}[case["verdict"]]
        lines = []
        strip = {key: None for key in ("brand_text", "composition_text", "pack_text", "expiry_text",
                                      "batch_text", "mrp_text", "mrp_value")}
        strip["mrp_fully_visible"] = False
        for row in case["lines"]:
            name = row["name_as_written"]
            strength = row["strength"] or None
            match = re.fullmatch(r"(.*?)\s+(\d+(?:\.\d+)?\s*(?:mg|mcg)?)", name)
            if match:
                name, name_strength = match.groups()
                strength = strength or name_strength
            unreadable = row["readable"] == "no" and temperature > 0
            lines.append(dict(line_no=int(row["line_no"]), raw_text=row["name_as_written"],
                              medicine_name=None if unreadable else name, strength=strength,
                              form=row["form"] or "unknown", dose_pattern=None, duration=None,
                              written_composition=None, read_status="unreadable" if unreadable else "clear",
                              alternate_reading=None, crossed_out=row["crossed_out"] == "yes",
                              likely_use="unknown", confidence=0.95))
            if row["strip_mrp"]:
                strip.update(mrp_text=f"M.R.P. ₹{row['strip_mrp']} for 10", mrp_value=float(row["strip_mrp"]),
                             mrp_fully_visible=True, brand_text=row["name_as_written"])
        return json.dumps(dict(image_check=dict(verdict=verdict, image_kind=case["kind"], reason=""),
                               lines=lines, strip=strip, overall_confidence=0.9)), 100, 50

    providers.PROVIDERS["gemini"] = mock
    with TemporaryDirectory() as output:
        images, errors, dangerous = run_bench.main(["--provider", "gemini", "--model", "mock-selftest"],
                                                   index=fixture_index(), results_dir=Path(output))
    if images != len(ground_truth) or errors or dangerous:
        raise SystemExit(f"Mock benchmark failed: {images} images, {errors} errors, {dangerous} unsafe decisions")


if __name__ == "__main__":
    main()
