"""Small synthetic catalog for testing the harness without the private data bundle."""

import csv
from pathlib import Path
from tempfile import TemporaryDirectory

from matcher import DBIndex

GROUND_TRUTH = Path(__file__).resolve().parents[1] / "ground_truth" / "ground_truth.csv"


def fixture_index():
    with GROUND_TRUTH.open(encoding="utf-8", newline="") as source:
        entries = {
            (row["name_as_written"], row["expected_salt_key"])
            for row in csv.DictReader(source) if row["expected_salt_key"]
        }
    entries.update({
        ("Ecorest 40", "esomeprazole 40mg | tablet"),
        ("MindTest", "flupentixol 500mcg + melitracen 10mg | tablet"),
    })
    with TemporaryDirectory() as tmp:
        brands = Path(tmp) / "brands.csv"
        with brands.open("w", encoding="utf-8", newline="") as output:
            writer = csv.writer(output)
            writer.writerow(["id", "name", "salt_key", "salt_key_status", "mrp", "units_per_pack"])
            for row_id, (name, salt_key) in enumerate(sorted(entries), start=1):
                writer.writerow([-row_id, name, salt_key, "ok", "", ""])
        return DBIndex(brands_path=brands)
