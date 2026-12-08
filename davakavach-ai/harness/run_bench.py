"""
Benchmark: read every image with one provider, let CODE decide, score against ground truth.

  GEMINI_API_KEY=... python3 run_bench.py --provider gemini
  OPENAI_API_KEY=... OPENAI_MODEL=gpt-5.4 python3 run_bench.py --provider openai
  python3 run_bench.py --provider gemini --env-file "C:/Users/<you>/Downloads/dk_ai/.env"   (key never copied anywhere)

Options: --model X, --no-double (skip second read), --only rx01.jpg,strip05.jpg, --workers 4
Writes results/<provider>_<model>_<time>/ : raw/*.json (model output), decisions.jsonl, score.md, lines.csv
"""
import argparse, concurrent.futures as cf, csv, json, os, sys, time
from pathlib import Path

H = Path(__file__).resolve().parent
sys.path.insert(0, str(H))
from providers import read_image, DEFAULT_MODEL, ProviderError  # noqa: E402
from matcher import DBIndex, decide, mkey, verify_symptom  # noqa: E402

ROOT = H.parent


def load_env(p):
    for line in Path(p).read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def load_gt(p):
    imgs = {}
    with open(p, encoding="utf-8") as f:
        for r in csv.DictReader(f):
            g = imgs.setdefault(r["image_file"], {"verdict": r["expected_verdict"], "kind": r["image_kind"], "lines": []})
            if r["line_no"]:
                g["lines"].append(r)
    return imgs


def norm_name(s):
    return mkey(s or "").replace(" ", "")


def score_image(gt, dec, read, idx=None):
    """Returns list of per-line score rows + image-level dict."""
    exp = gt["verdict"]
    got = dec["verdict"]
    exp_ok = exp == "ok"
    img = {"verdict_expected": exp, "verdict_got": got,
           "verdict_correct": (got == "ok") == exp_ok and (exp_ok or {"reject_blurry": "blurry", "reject_selfie": "selfie_or_person", "not_medical": "not_medical"}.get(exp) == got),
           "rejected_correctly": (not exp_ok and got != "ok") or (exp_ok and got == "ok")}
    rows = []
    if not exp_ok:
        return img, rows
    used = set()
    plines = read.get("lines", []) if read else []
    for g in gt["lines"]:
        # pair GT line with a decision: same name first, else same position
        best = None
        for j, d in enumerate(dec.get("lines", [])):
            if j in used:
                continue
            if norm_name(plines[j].get("medicine_name")) and norm_name(plines[j].get("medicine_name"))[:4] == norm_name(g["name_as_written"])[:4]:
                best = j
                break
        if best is None:
            k = int(g["line_no"]) - 1
            if k < len(dec.get("lines", [])) and k not in used:
                best = k
        d = dec["lines"][best] if best is not None else None
        p = plines[best] if best is not None else {}
        if best is not None:
            used.add(best)
        exp_sk = g.get("expected_salt_key", "")
        crossed = g.get("crossed_out") == "yes"
        status = d["status"] if d else "missing"
        sk = d["salt_key"] if d else None
        switch = bool(d and d["switch_allowed"])
        # simulate an honest patient on the symptom grid: picks the TRUE medicine's use
        sym = None
        if d and d["status"] == "confirm_by_symptom" and idx is not None:
            true_icons = sorted(idx.icons_of(exp_sk)) if exp_sk else []
            after = verify_symptom(d, true_icons[0] if true_icons else "dont_know")
            sym = "passed_right" if after["status"] == "matched" and after["salt_key"] == exp_sk else \
                  "passed_WRONG" if after["status"] == "matched" else "fell_back_unsure"
        row = {
            "image": g["image_file"], "line": g["line_no"], "gt_name": g["name_as_written"], "read_name": p.get("medicine_name"),
            "read_strength": p.get("strength"), "read_status": p.get("read_status"), "conf": p.get("confidence"),
            "status": status, "salt_key": sk, "expected_salt_key": exp_sk,
            "name_exact": norm_name(p.get("medicine_name")) + norm_name(p.get("strength")) in (norm_name(g["name_as_written"]),) or
                          norm_name(p.get("medicine_name")) == norm_name(g["name_as_written"]),
            "salt_key_correct": (sk == exp_sk) if exp_sk else (status == "crossed_out"),
            "switch_allowed": switch,
            # the one number that matters for safety: options shown for the WRONG medicine
            "dangerous": switch and exp_sk != "" and sk != exp_sk,
            "locked_expected": g.get("expect_locked") == "yes",
            "locked_respected": (not switch) if g.get("expect_locked") == "yes" else None,
            "said_unsure": status in ("unreadable", "not_found", "ambiguous", "confirm", "confirm_by_symptom", "unsure"),
            "symptom_check": sym,
            "readable_gt": g["readable"],
            "crossed_handled": (status == "crossed_out") if crossed else None,
            "why": "; ".join(d["why"]) if d else "",
            "voice_hi": d["voice_hi"] if d else "",
        }
        if g.get("strip_mrp"):
            m = dec.get("strip_mrp") or {}
            row["mrp_expected"] = g["strip_mrp"]
            row["mrp_read"] = (read.get("strip") or {}).get("mrp_value") if read else None
            row["mrp_status"] = m.get("status")
            row["mrp_correct"] = row["mrp_read"] is not None and abs(float(row["mrp_read"]) - float(g["strip_mrp"])) < 0.01
        rows.append(row)
    return img, rows


def pct(a, b):
    return f"{(100 * a / b):.0f}% ({a}/{b})" if b else "n/a"


def main(argv=None, *, index=None, results_dir=ROOT / "results"):
    ap = argparse.ArgumentParser()
    ap.add_argument("--provider", required=True, choices=["gemini", "openai"])
    ap.add_argument("--model")
    ap.add_argument("--env-file")
    ap.add_argument("--no-double", action="store_true")
    ap.add_argument("--only")
    ap.add_argument("--workers", type=int, default=3)
    ap.add_argument("--gt", default=str(ROOT / "ground_truth" / "ground_truth.csv"))
    ap.add_argument("--rescore", help="results dir: re-run code decisions on saved raw reads, no API calls")
    a = ap.parse_args(argv)
    if a.env_file:
        load_env(a.env_file)
    model = a.model or DEFAULT_MODEL[a.provider]()
    gt = load_gt(a.gt)
    files = [f for f in gt if (ROOT / "images" / f).exists()]
    if a.only:
        files = [f for f in files if f in a.only.split(",")]
    if not files:
        ap.error("no benchmark images matched the input selection")
    try:
        idx = index if index is not None else DBIndex()
    except FileNotFoundError as exc:
        ap.error(str(exc))
    out = results_dir / (f"{Path(a.rescore).name}_rescored_{time.strftime('%H%M')}" if a.rescore else f"{a.provider}_{model}_{time.strftime('%Y%m%d-%H%M')}")
    (out / "raw").mkdir(parents=True, exist_ok=True)
    print(f"{len(files)} images, {a.provider}/{model}, double-read={'off' if a.no_double else 'on'} -> {out}")

    def one(f):
        if a.rescore:
            raw = json.loads((Path(a.rescore) / "raw" / f"{f}.json").read_text(encoding="utf-8"))
            return f, raw["read1"], raw["meta1"], raw["read2"], raw["meta2"], raw["error"]
        p = ROOT / "images" / f
        try:
            r1, m1 = read_image(p, a.provider, model, temperature=0.0)
            r2, m2 = (None, None) if a.no_double else read_image(p, a.provider, model, temperature=0.7)
        except ProviderError as e:
            return f, None, None, None, None, str(e)
        return f, r1, m1, r2, m2, None

    results = {}
    with cf.ThreadPoolExecutor(a.workers) as ex:
        for f, r1, m1, r2, m2, err in ex.map(one, files):
            results[f] = (r1, m1, r2, m2, err)
            (out / "raw" / f"{f}.json").write_text(json.dumps({"read1": r1, "meta1": m1, "read2": r2, "meta2": m2, "error": err}, ensure_ascii=False, indent=1), encoding="utf-8")
            print(f"  {f}: {'ERROR ' + err[:120] if err else r1['image_check']['verdict'] + ', ' + str(len(r1.get('lines', []))) + ' lines, ' + str(m1['latency_s']) + 's'}")

    img_scores, line_rows, single_rows, metas, errors = [], [], [], [], []
    with open(out / "decisions.jsonl", "w", encoding="utf-8") as fd:
        for f in files:
            r1, m1, r2, m2, err = results[f]
            if err:
                errors.append((f, err))
                continue
            metas += [m for m in (m1, m2) if m]
            dec = decide(idx, r1, r2)
            fd.write(json.dumps({"image": f, **dec}, ensure_ascii=False) + "\n")
            im, rows = score_image(gt[f], dec, r1, idx)
            img_scores.append(im)
            line_rows += rows
            _, srows = score_image(gt[f], decide(idx, r1, None), r1)   # same read, no double-read check
            single_rows += srows

    if line_rows:
        keys = sorted({k for r in line_rows for k in r})
        with open(out / "lines.csv", "w", newline="", encoding="utf-8") as fl:
            w = csv.DictWriter(fl, keys)
            w.writeheader()
            w.writerows(line_rows)

    real = [r for r in line_rows if r["expected_salt_key"]]
    single_real = [r for r in single_rows if r["expected_salt_key"]]
    lock = [r for r in line_rows if r["locked_expected"]]
    unreadable = [r for r in real if r["readable_gt"] == "no"]
    clear = [r for r in real if r["readable_gt"] == "yes"]
    strips = [r for r in line_rows if "mrp_expected" in r]
    rej = [i for i in img_scores if i["verdict_expected"] != "ok"]
    lat = sorted(m["latency_s"] for m in metas)
    cost = sum(m["cost_usd"] for m in metas)
    n_img = len(img_scores)
    md = [f"# Prescription reading benchmark: {a.provider} / {model}",
          f"Run {time.strftime('%d %b %Y %H:%M')} on {n_img} images ({len(errors)} errors). Double read: {'off' if a.no_double else 'on'}. "
          "Test set: SYNTHETIC (see ground_truth/HOW_TO_FILL.md); real Lucknow phone photos are the final test.", "",
          "| Metric | Result |", "|---|---|",
          f"| **Dangerous: options shown for the wrong medicine** (must be 0) | **{sum(r['dangerous'] for r in real)}** (single read: {sum(r['dangerous'] for r in single_real)}) |",
          f"| Locked drugs never switched (Thyronorm, glimepiride) | {pct(sum(bool(r['locked_respected']) for r in lock), len(lock))} |",
          f"| Correct salt_key found (code, from the reading) | {pct(sum(r['salt_key_correct'] for r in real), len(real))} |",
          f"| Medicine name read exactly | {pct(sum(r['name_exact'] for r in real), len(real))} |",
          f"| Auto-matched with no question (switch allowed or locked-but-matched) | {pct(sum(r['status'] == 'matched' for r in real), len(real))} |",
          f"| Asked the patient instead (confirm / पक्का नहीं) | {pct(sum(r['said_unsure'] for r in real), len(real))} |",
          f"| Unreadable lines flagged, not guessed | {pct(sum(r['said_unsure'] or r['salt_key_correct'] for r in unreadable), len(unreadable))} |",
          f"| Clear lines over-flagged as unsure | {pct(sum(r['said_unsure'] for r in clear), len(clear))} |",
          f"| Symptom-icon checks (honest patient): passed right / passed WRONG / fell back to पक्का नहीं | {sum(r['symptom_check'] == 'passed_right' for r in line_rows)} / **{sum(r['symptom_check'] == 'passed_WRONG' for r in line_rows)}** / {sum(r['symptom_check'] == 'fell_back_unsure' for r in line_rows)} |",
          f"| Crossed-out lines ignored | {pct(sum(bool(r['crossed_handled']) for r in line_rows if r['crossed_handled'] is not None), sum(1 for r in line_rows if r['crossed_handled'] is not None))} |",
          f"| Strip MRP read exactly | {pct(sum(bool(r.get('mrp_correct')) for r in strips), len(strips))} |",
          f"| Reject photos rejected (blurry, selfie, bill) | {pct(sum(i['verdict_got'] != 'ok' for i in rej), len(rej))} |",
          f"| Good photos accepted | {pct(sum(i['verdict_got'] == 'ok' for i in img_scores if i['verdict_expected'] == 'ok'), sum(1 for i in img_scores if i['verdict_expected'] == 'ok'))} |",
          f"| Latency per call (median / max) | {lat[len(lat) // 2] if lat else 0}s / {lat[-1] if lat else 0}s |",
          f"| Cost for this run (placeholder prices in providers.py) | ${cost:.4f} for {len(metas)} calls |", "",
          "## Lines", "", "| Image | # | Written | Read | Status | salt_key | OK | Why |", "|---|---|---|---|---|---|---|---|"]
    for r in line_rows:
        md.append(f"| {r['image']} | {r['line']} | {r['gt_name']} | {r['read_name']} {r['read_strength'] or ''} ({r['read_status']}, {r['conf']}) | {r['status']}{' 🔒' if r['locked_expected'] else ''} | {(r['salt_key'] or '').replace('|', '/')} | {'✅' if r['salt_key_correct'] else ('⛔' if r['dangerous'] else '—')} | {r['why'][:90]} |")
    md += ["", "## Images", "", "| Image | Expected | Got |", "|---|---|---|"]
    for f, i in zip([f for f in files if not results[f][4]], img_scores):
        md.append(f"| {f} | {i['verdict_expected']} | {i['verdict_got']} |")
    if errors:
        md += ["", "## Errors"] + [f"- {f}: {e[:300]}" for f, e in errors]
    (out / "score.md").write_text("\n".join(md), encoding="utf-8")
    print("\n".join(md[:20]))
    print(f"\nFull report: {out / 'score.md'}")
    return len(img_scores), len(errors), sum(r["dangerous"] for r in real)


if __name__ == "__main__":
    _, errors, dangerous = main()
    raise SystemExit(1 if errors or dangerous else 0)
