"""
Build the two rule tables from published lists, keyed on the SAME salt names as salt_key.

    python3 -I scripts/build_rules.py data/all_salts.csv sources/rule_lists data/

Outputs (data/):
  rx_schedule.csv        salt, schedule (H/H1/X), source            -> table rx_schedule
  high_risk_salts.csv    salt, category, note, reviewed_by, source, basis, lock_forms, sr_only -> table high_risk_salts
  rules_match_report.csv every source entry -> which DB salt names it matched (for review)

Matching: a source entry is reduced to its base words (counter-ions like hydrochloride/sodium dropped,
sulph->sulf, oestr->estr, saltkey synonyms applied). It matches every DB salt name that contains ALL
those base words (so "phenytoin" also catches "phenytoin sodium", "valproate" catches "sodium valproate").
That leans inclusive on purpose: a false match only adds a "bring prescription" line or a lock.
"""
import csv, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import saltkey

EXTRA_IONS = {"bisulfate", "chloride", "furoate", "decanoate", "enanthate", "olamine", "undecanoate",
              "diacetate", "stearoylglycolate", "tromethamine", "besylate", "pentahydrate", "hydrochloride",
              "lactate", "tosilate", "etexilate", "salts", "its", "and", "of", "the"}
IONS = (saltkey.COUNTER_IONS | EXTRA_IONS) - {"calcium", "magnesium"}  # "calcium dobesilate" keeps calcium

def base_words(name):
    s = saltkey.ascii_lower(name)
    s = re.sub(r"\([^)]*\)", " ", s)
    s = re.sub(r"[^a-z0-9 ]", " ", s)
    for pat, rep in saltkey.SPELLING:
        s = re.sub(pat, rep, s)
    s = re.sub(r"\s+", " ", s).strip()
    s = saltkey.SYN.get(s, s)
    words = [saltkey.SYN.get(w, w) for w in s.split()]
    words = [w for w in words if not re.fullmatch(r"\d+", w)]
    core = [w for w in words if w not in IONS]
    return core or words

def load_salts(path):
    with open(path) as f:
        return {r["salt"]: int(r["n_brands"] or 0) for r in csv.DictReader(f)}

def matcher(db_salts):
    toks = {s: set(s.split()) for s in db_salts}
    def match(name):
        b = set(base_words(name))
        hits = sorted(s for s, t in toks.items() if b <= t)
        return hits, " ".join(base_words(name))
    return match

# ------------------------------------------------------------------ Schedule H class entries, expanded
# The Schedule H text has class entries; these are the members we expand them to (INN names).
H_SRC = "Schedule H, Drugs Rules 1945 (GSR 160(E) 16-03-2006 as amended; list as of 19-11-2026)"
H_CLASSES = {   # comma-separated INN names
    "Antibiotics": """amoxicillin, ampicillin, cloxacillin, dicloxacillin, flucloxacillin, piperacillin, ticarcillin, carbenicillin,
      sultamicillin, penicillin, benzathine penicillin, procaine penicillin, penicillin v, penicillin g, sulbactam, tazobactam, avibactam,
      cefalexin, cefaclor, cefprozil, cefadroxil, cefuroxime, cefazolin, cefoxitin, cefoperazone, ceftaroline,
      azithromycin, erythromycin, roxithromycin, clarithromycin, spiramycin, lincomycin, clindamycin,
      doxycycline, minocycline, tetracycline, oxytetracycline, demeclocycline, lymecycline, tigecycline,
      gentamicin, amikacin, tobramycin, netilmicin, kanamycin, streptomycin, neomycin, framycetin, sisomicin,
      ciprofloxacin, ofloxacin, norfloxacin, pefloxacin, lomefloxacin, nadifloxacin, gatifloxacin, besifloxacin, levonadifloxacin,
      chloramphenicol, vancomycin, teicoplanin, daptomycin, colistin, polymyxin b, bacitracin, gramicidin, mupirocin, fusidic acid,
      rifaximin, fosfomycin, nitrofurantoin, trimethoprim, linezolid, aztreonam, natamycin, nystatin, amphotericin b, griseofulvin,
      mitomycin, bleomycin, dactinomycin, doxorubicin""",
    "Corticosteroids": """hydrocortisone, prednisolone, prednisone, methylprednisolone, dexamethasone, betamethasone, deflazacort,
      triamcinolone, budesonide, beclometasone, fluticasone, mometasone, ciclesonide, clobetasol, clobetasone, halobetasol,
      fluocinolone, fluocinonide, desonide, desoximetasone, diflorasone, alclometasone, halometasone, prednicarbate,
      loteprednol, difluprednate, fluorometholone, fludrocortisone, flunisolide""",
    "Androgenic, anabolic, oestrogenic & progestational substances": """testosterone, nandrolone, stanozolol, oxandrolone, mesterolone,
      estradiol, ethinyl estradiol, ethinylestradiol, conjugated estrogens, estriol, progesterone, dydrogesterone, hydroxyprogesterone,
      medroxyprogesterone, norethisterone, levonorgestrel, desogestrel, drospirenone, dienogest, gestodene, cyproterone, tibolone,
      allylestrenol, megestrol, lynestrenol, norgestrel""",
    "Phenothiazine derivatives": """chlorpromazine, promethazine, prochlorperazine, trifluoperazine, fluphenazine, thioridazine, perphenazine,
      promazine, trimeprazine""",
    "Ergot alkaloids": "ergotamine, dihydroergotamine, methylergometrine, ergometrine",
    "Rauwolfia alkaloids": "reserpine",
    "Para-amino benzene sulphonamide, its salts & derivatives": """sulfamethoxazole, sulfadiazine, silver sulfadiazine, sulfacetamide,
      sulfasalazine, sulfamethopyrazine, sulfadoxine""",
    "Halogenated hydroxyquinolines": "clioquinol, chlorquinaldol, diiodohydroxyquinoline, iodochlorhydroxyquinoline",
    "Pituitary gland active principles": "vasopressin, desmopressin, somatropin, terlipressin",
    "Narcotic drugs listed in the NDPS Act, 1985": "morphine, fentanyl, pethidine, oxycodone, methadone, tapentadol",
    "Insulin human": "insulin",
}

def parse_class(txt):
    return [n.strip() for n in txt.replace("\n", " ").split(",") if n.strip()]

# ------------------------------------------------------------------ high-risk (never auto-switch)
NTI = "Liu M et al. Narrow Therapeutic Index Drugs: Regulatory Frameworks... Pharmaceutics 2026;18(9):1190, doi:10.3390/pharmaceutics18091190, Table 1"
MHRA = "MHRA Drug Safety Update 24-11-2017, antiepileptic switching category"
ISMP = "ISMP List of High-Alert Medications in Community/Ambulatory Care (2021)"
SPS_ = 'NHS SPS "Example medicines to prescribe by brand name in primary care" (updated 02-04-2026)'
ISMP_AC = "ISMP List of High-Alert Medications in Acute Care (2024): antiarrhythmics"
HANDOFF = "DavaKavach Team Handoff (high-risk examples)"
# (names, category, basis, form spec, note) — form spec: see comment below
HIGH_RISK = [
  # thyroid
  ("levothyroxine", "thyroid", "NTI: FDA, EMA, Korea, Egypt, Hong Kong, Saudi, China; " + HANDOFF, False, "narrow therapeutic index"),
  ("liothyronine", "thyroid", "NTI: FDA, Korea", False, "narrow therapeutic index"),
  # blood thinners
  ("warfarin", "blood_thinner", "NTI: FDA, Health Canada, Japan, Korea, Egypt, Jordan, Hong Kong, China; ISMP; " + HANDOFF, False, "narrow therapeutic index"),
  ("acenocoumarol", "blood_thinner", "NTI: EMA; ISMP antithrombotics; " + HANDOFF, False, "narrow therapeutic index"),
  ("nicoumalone", "blood_thinner", "= acenocoumarol. NTI: EMA; ISMP antithrombotics", False, "narrow therapeutic index"),
  ("phenindione", "blood_thinner", "ISMP antithrombotics (oral anticoagulant)", False, "high-alert anticoagulant"),
  ("dabigatran", "blood_thinner", "ISMP antithrombotics (direct thrombin inhibitor)", False, "high-alert anticoagulant"),
  ("rivaroxaban", "blood_thinner", "ISMP antithrombotics (factor Xa inhibitor)", False, "high-alert anticoagulant"),
  ("apixaban", "blood_thinner", "ISMP antithrombotics (factor Xa inhibitor)", False, "high-alert anticoagulant"),
  ("edoxaban", "blood_thinner", "ISMP antithrombotics (factor Xa inhibitor)", False, "high-alert anticoagulant"),
  ("heparin", "blood_thinner", "ISMP antithrombotics", True, "high-alert anticoagulant (topical heparin gels not locked)"),
  ("enoxaparin", "blood_thinner", "ISMP antithrombotics", False, "high-alert anticoagulant"),
  ("dalteparin", "blood_thinner", "ISMP antithrombotics", False, "high-alert anticoagulant"),
  ("fondaparinux", "blood_thinner", "ISMP antithrombotics", False, "high-alert anticoagulant"),
  # heart
  ("digoxin", "heart", "NTI: FDA, Health Canada, Japan, Korea, Egypt, Hong Kong, China; " + HANDOFF, False, "narrow therapeutic index"),
  ("digitoxin", "heart", "NTI: Japan, Korea, Egypt, Hong Kong", False, "narrow therapeutic index"),
  ("flecainide", "heart", "NTI: Health Canada (critical dose), Korea, Egypt, Hong Kong", False, "narrow therapeutic index"),
  ("quinidine", "heart", "NTI: Japan, Korea, Egypt, Jordan, Hong Kong, China", False, "narrow therapeutic index"),
  ("disopyramide", "heart", "NTI: Japan, Korea, Egypt, Jordan, Hong Kong, China", False, "narrow therapeutic index"),
  ("procainamide", "heart", "NTI: Japan, Korea, Egypt, Jordan, Hong Kong, China", False, "narrow therapeutic index"),
  ("aprindine", "heart", "NTI: Japan, Korea, Egypt, Hong Kong", False, "narrow therapeutic index"),
  ("amiodarone", "heart", HANDOFF + "; " + ISMP_AC, False, "antiarrhythmic, narrow margin"),
  ("propafenone", "heart", ISMP_AC, False, "antiarrhythmic"),
  ("mexiletine", "heart", ISMP_AC, False, "antiarrhythmic"),
  ("sotalol", "heart", ISMP_AC, False, "antiarrhythmic"),
  ("clonidine", "heart", "NTI: Japan, Korea, Egypt, Jordan, Hong Kong, China; FDA PSG (transdermal)", ["patch"], "patch only; oral clonidine unlocked by team decision 6 Dec"),
  ("guanethidine", "heart", "NTI: Japan, Korea, Egypt, Jordan, Hong Kong", True, "narrow therapeutic range"),
  ("isoprenaline", "heart", "NTI: Japan, Korea, Egypt, Jordan, Hong Kong, China", False, "narrow therapeutic range"),
  ("isoproterenol", "heart", "= isoprenaline. NTI: Japan, Korea, Egypt, Jordan, Hong Kong, China", False, "narrow therapeutic range"),
  # seizure (MHRA cat 1+2 all; cat 3 except gabapentin/pregabalin, mostly prescribed for nerve pain)
  ("phenytoin", "seizure", "NTI: FDA, Health Canada, Japan, Korea, Egypt, Jordan, Hong Kong, China; MHRA cat 1; ISMP; " + HANDOFF, False, "narrow therapeutic index"),
  ("fosphenytoin", "seizure", "prodrug of phenytoin (NTI); MHRA cat 1", False, "narrow therapeutic index"),
  ("carbamazepine", "seizure", "NTI: FDA, Japan, Korea, Egypt, Jordan, Saudi, Hong Kong, China; MHRA cat 1; ISMP; " + HANDOFF, False, "narrow therapeutic index"),
  ("phenobarbital", "seizure", "NTI: Japan, Korea, Egypt, Hong Kong; MHRA cat 1", False, "narrow therapeutic index"),
  ("phenobarbitone", "seizure", "= phenobarbital. NTI: Japan, Korea; MHRA cat 1", False, "narrow therapeutic index"),
  ("primidone", "seizure", "NTI: Japan, Korea, Egypt, Jordan, China; MHRA cat 1", False, "narrow therapeutic index"),
  ("valproate", "seizure", "NTI: FDA, Japan, Korea, Egypt, Jordan, Saudi, Hong Kong, China; MHRA cat 2; ISMP; " + HANDOFF, False, "narrow therapeutic index"),
  ("valproic", "seizure", "NTI: FDA, Japan, Korea, Saudi, China (valproic acid); MHRA cat 2; ISMP", False, "narrow therapeutic index"),
  ("divalproex", "seizure", "NTI: FDA, Japan, Korea, Saudi, China (divalproex); MHRA cat 2", False, "narrow therapeutic index"),
  ("ethosuximide", "seizure", "NTI: Japan, Korea, Egypt; MHRA cat 3", False, "narrow therapeutic index"),
  ("clonazepam", "seizure", "NTI: Japan, Korea, Egypt, Hong Kong; MHRA cat 2", False, "narrow therapeutic index"),
  ("zonisamide", "seizure", "NTI: Japan, Korea, Egypt, Hong Kong; MHRA cat 2", False, "narrow therapeutic index"),
  ("lamotrigine", "seizure", MHRA + " 2; ISMP", False, "switch only on clinical judgement"),
  ("oxcarbazepine", "seizure", MHRA + " 2", False, "switch only on clinical judgement"),
  ("eslicarbazepine", "seizure", MHRA + " 2", False, "switch only on clinical judgement"),
  ("topiramate", "seizure", MHRA + " 2", False, "switch only on clinical judgement"),
  ("clobazam", "seizure", MHRA + " 2", False, "switch only on clinical judgement"),
  ("perampanel", "seizure", MHRA + " 2", False, "switch only on clinical judgement"),
  ("rufinamide", "seizure", MHRA + " 2", False, "switch only on clinical judgement"),
  ("levetiracetam", "seizure", MHRA + " 3; locked anyway (zero-risk rule for seizure drugs)", False, "seizure drug"),
  ("brivaracetam", "seizure", MHRA + " 3; locked anyway (zero-risk rule for seizure drugs)", False, "seizure drug"),
  ("lacosamide", "seizure", MHRA + " 3; locked anyway (zero-risk rule for seizure drugs)", False, "seizure drug"),
  ("vigabatrin", "seizure", MHRA + " 3; locked anyway (zero-risk rule for seizure drugs)", False, "seizure drug"),
  ("tiagabine", "seizure", MHRA + " 3; locked anyway (zero-risk rule for seizure drugs)", False, "seizure drug"),
  # other NTI / high-alert
  ("lithium", "other", "NTI: FDA, Health Canada, Japan, Korea, Egypt, Jordan, Hong Kong, China; " + HANDOFF, False, "mood stabiliser, narrow therapeutic index"),
  ("theophylline", "other", "NTI: FDA, Health Canada, Japan, Korea, Egypt, Jordan, Hong Kong, China", False, "narrow therapeutic index"),
  ("aminophylline", "other", "NTI: Japan, Korea, Egypt, Jordan, Hong Kong, China", False, "narrow therapeutic index"),
  ("theophyllinate", "other", "choline theophylline. NTI: Japan, Korea, Hong Kong, China", False, "narrow therapeutic index"),
  ("diprophylline", "other", "NTI: Japan, Korea, Egypt, Jordan, Hong Kong, China", False, "narrow therapeutic index"),
  ("dyphylline", "other", "= diprophylline. NTI: Japan, Korea, Egypt, Jordan, Hong Kong", False, "narrow therapeutic index"),
  ("proxyphylline", "other", "NTI: Japan, Hong Kong", False, "narrow therapeutic index"),
  ("tacrolimus", "other", "NTI: FDA, Health Canada, EMA, Japan, Korea, Egypt, Saudi, Hong Kong, China; ISMP immunosuppressants", True, "transplant immunosuppressant (ointment not locked)"),
  ("ciclosporin", "other", "NTI: FDA, Health Canada, EMA, Japan, Korea, Egypt, Hong Kong, China; ISMP immunosuppressants", True, "transplant immunosuppressant (eye drops not locked)"),
  ("cyclosporine", "other", "= ciclosporin. NTI: FDA, Health Canada, EMA, Japan, Korea", True, "transplant immunosuppressant"),
  ("cyclosporin", "other", "= ciclosporin. NTI: FDA, Health Canada, EMA, Japan, Korea", True, "transplant immunosuppressant"),
  ("sirolimus", "other", "NTI: FDA, Health Canada, EMA, Korea, Egypt, Saudi, Hong Kong, China; ISMP immunosuppressants", True, "transplant immunosuppressant"),
  ("everolimus", "other", "NTI: FDA, EMA, Korea, Saudi, China; ISMP immunosuppressants", True, "transplant immunosuppressant"),
  ("mycophenolate", "other", "NTI: China expert consensus; ISMP immunosuppressants", False, "transplant immunosuppressant"),
  ("mycophenolic", "other", "NTI: China expert consensus; ISMP immunosuppressants", False, "transplant immunosuppressant"),
  ("azathioprine", "other", "ISMP immunosuppressants", False, "immunosuppressant"),
  ("methotrexate", "other", "NTI: Japan, Korea, Egypt, Hong Kong, China; ISMP (oral methotrexate, non-oncologic)", False, "weekly dosing, narrow margin"),
  ("mercaptopurine", "other", "NTI: China expert consensus; ISMP chemotherapy", False, "chemotherapy"),
  ("colchicine", "other", "NTI: EMA, Saudi", False, "narrow therapeutic index"),
  ("chloramphenicol", "other", "NTI: Hong Kong", True, "oral/injection only; eye/ear drops not locked"),
  ("vancomycin", "other", "NTI: China expert consensus (therapeutic drug monitoring)", True, "TDM antibiotic"),
  ("teicoplanin", "other", "NTI: China expert consensus (therapeutic drug monitoring)", True, "TDM antibiotic"),
  ("voriconazole", "other", "NTI: China expert consensus (therapeutic drug monitoring)", True, "TDM antifungal"),
  ("amphotericin", "other", "NTI: China expert consensus (recommended)", True, "TDM antifungal"),
  ("busulfan", "other", "NTI: China expert consensus (recommended); ISMP chemotherapy", False, "chemotherapy"),
  ("levodopa", "other", "NTI: Hong Kong (levodopa/carbidopa)", False, "Parkinson's"),
  # sulfonylureas: LOCKED (re-locked by team decision 6 Dec night, after a brief unlock): NTI in Japan/Korea/Egypt/HK + ISMP oral sulfonylureas
  ("glimepiride", "other", "NTI: Japan, Korea, Egypt, Hong Kong (sulfonylurea compounds); ISMP oral sulfonylureas", False, "sulfonylurea: low-sugar risk"),
  ("gliclazide", "other", "NTI: Japan, Korea, Egypt, Hong Kong (sulfonylureas; HK names gliclazide); ISMP oral sulfonylureas", False, "sulfonylurea: low-sugar risk"),
  ("glibenclamide", "other", "NTI: Japan, Korea, Egypt, Hong Kong (sulfonylureas; HK names glibenclamide); ISMP oral sulfonylureas", False, "sulfonylurea: low-sugar risk"),
  ("glyburide", "other", "= glibenclamide. NTI sulfonylureas; ISMP oral sulfonylureas", False, "sulfonylurea: low-sugar risk"),
  ("glipizide", "other", "NTI: Japan, Korea, Egypt, Hong Kong (sulfonylurea compounds); ISMP oral sulfonylureas", False, "sulfonylurea: low-sugar risk"),
  ("tolbutamide", "other", "NTI: Hong Kong (named), Japan, Korea; ISMP oral sulfonylureas", False, "sulfonylurea: low-sugar risk"),
  ("chlorpropamide", "other", "NTI: Japan, Korea, Egypt, Hong Kong (sulfonylurea compounds); ISMP oral sulfonylureas", False, "sulfonylurea: low-sugar risk"),
  ("glybuzole", "other", "NTI: Japan, Hong Kong", False, "sulfonylurea-like: low-sugar risk"),
  # benzodiazepines (and the benzo-like etizolam): LOCKED alone or in any combo. Team decision (Kundu) 6 Dec 2026 23:15 IST
  # after a real Rx test: dependence/withdrawal risk; most are NDPS psychotropics. Plain SSRIs and flupenthixol+melitracen stay switchable (exact match only).
  ("alprazolam", "other", "DavaKavach team decision 06-12-2026 (Kundu); NDPS Act psychotropic substances schedule; dependence/withdrawal risk", False, "benzodiazepine: never switch"),
  ("clonazepam", "other", "DavaKavach team decision 06-12-2026 (Kundu); NDPS Act psychotropic substances schedule; dependence/withdrawal risk", False, "benzodiazepine: never switch"),
  ("etizolam", "other", "DavaKavach team decision 06-12-2026 (Kundu); NDPS Act psychotropic substances schedule; dependence/withdrawal risk", False, "benzodiazepine: never switch"),
  ("lorazepam", "other", "DavaKavach team decision 06-12-2026 (Kundu); NDPS Act psychotropic substances schedule; dependence/withdrawal risk", False, "benzodiazepine: never switch"),
  ("diazepam", "other", "DavaKavach team decision 06-12-2026 (Kundu); NDPS Act psychotropic substances schedule; dependence/withdrawal risk", False, "benzodiazepine: never switch"),
  ("chlordiazepoxide", "other", "DavaKavach team decision 06-12-2026 (Kundu); NDPS Act psychotropic substances schedule; dependence/withdrawal risk", False, "benzodiazepine: never switch"),
  ("clobazam", "other", "DavaKavach team decision 06-12-2026 (Kundu); NDPS Act psychotropic substances schedule; dependence/withdrawal risk", False, "benzodiazepine: never switch"),
  ("nitrazepam", "other", "DavaKavach team decision 06-12-2026 (Kundu); NDPS Act psychotropic substances schedule; dependence/withdrawal risk", False, "benzodiazepine: never switch"),
  ("midazolam", "other", "DavaKavach team decision 06-12-2026 (Kundu); NDPS Act psychotropic substances schedule; dependence/withdrawal risk", False, "benzodiazepine: never switch"),
  ("temazepam", "other", "DavaKavach team decision 06-12-2026 (Kundu); NDPS Act psychotropic substances schedule; dependence/withdrawal risk", False, "benzodiazepine: never switch"),
  ("oxazepam", "other", "DavaKavach team decision 06-12-2026 (Kundu); NDPS Act psychotropic substances schedule; dependence/withdrawal risk", False, "benzodiazepine: never switch"),
  ("clorazepate", "other", "DavaKavach team decision 06-12-2026 (Kundu); NDPS Act psychotropic substances schedule; dependence/withdrawal risk", False, "benzodiazepine: never switch"),
  ("bromazepam", "other", "DavaKavach team decision 06-12-2026 (Kundu); NDPS Act psychotropic substances schedule; dependence/withdrawal risk", False, "benzodiazepine: never switch"),
  ("flurazepam", "other", "DavaKavach team decision 06-12-2026 (Kundu); NDPS Act psychotropic substances schedule; dependence/withdrawal risk", False, "benzodiazepine: never switch"),
  ("triazolam", "other", "DavaKavach team decision 06-12-2026 (Kundu); NDPS Act psychotropic substances schedule; dependence/withdrawal risk", False, "benzodiazepine: never switch"),
  ("lormetazepam", "other", "DavaKavach team decision 06-12-2026 (Kundu); NDPS Act psychotropic substances schedule; dependence/withdrawal risk", False, "benzodiazepine: never switch"),
  ("flunitrazepam", "other", "DavaKavach team decision 06-12-2026 (Kundu); NDPS Act psychotropic substances schedule; dependence/withdrawal risk", False, "benzodiazepine: never switch"),
  # insulin (ISMP: all insulins). Insulin products are not interchangeable without a doctor.
  ("insulin", "other", "ISMP high-alert: insulins, all formulations; NHS SPS (biologics)", False, "insulin"),
  # Unlocked by team decision 6 Dec (external review: legacy-only NTI listings): clindamycin, progesterone,
  # ethinyl estradiol, oral prazosin/minoxidil/clonidine, dronedarone. DOACs and all seizure drugs stay locked.
  # --- added 6 Dec after external review (each source checked) ---
  # 4th field: False = all forms, True = systemic forms only, list = only these forms, "sr" = only modified-release
  ("fentanyl", "other", "ISMP high-alert: opioids; review 6 Dec (patch/transmucosal release differs)", False, "strong opioid"),
  ("buprenorphine", "other", SPS_ + " (buprenorphine patches); ISMP opioids", False, "opioid: patch/sublingual products differ"),
  ("methadone", "other", "ISMP high-alert: opioids", False, "opioid"),
  ("morphine", "other", SPS_ + " (morphine MR)", "sr", "MR opioid"),
  ("oxycodone", "other", SPS_ + " (oxycodone MR)", "sr", "MR opioid"),
  ("hydromorphone", "other", "ISMP high-alert: opioids (MR)", "sr", "MR opioid"),
  ("tramadol", "other", SPS_ + " (tramadol MR)", "sr", "MR opioid"),
  ("tapentadol", "other", "ISMP high-alert: opioids (MR)", "sr", "MR opioid"),
  ("clozapine", "other", SPS_ + " (brand-linked blood monitoring)", False, "needs blood-count monitoring"),
  ("mesalazine", "other", SPS_ + " (release coatings differ)", False, "gut-release coatings differ"),
  ("diltiazem", "heart", SPS_ + " (diltiazem MR)", "sr", "MR versions not equivalent"),
  ("nifedipine", "heart", SPS_ + " (nifedipine MR)", "sr", "MR versions not equivalent"),
  ("metolazone", "heart", SPS_ + " (bioavailability differs)", False, "strong diuretic, bioavailability differs"),
  ("pimozide", "other", "FDA NTI (product-specific guidance); QT risk", False, "QT prolongation"),
  ("isotretinoin", "other", "ISMP high-alert: pregnancy-contraindicated", True, "causes birth defects (gels not locked)"),
  ("acitretin", "other", "ISMP high-alert: pregnancy-contraindicated; Schedule H Sl. 552 (GSR 357(E) 2022)", False, "causes birth defects"),
  ("bosentan", "other", "ISMP high-alert: pregnancy-contraindicated", False, "causes birth defects"),
  ("ambrisentan", "other", "ISMP high-alert: pregnancy-contraindicated", False, "causes birth defects"),
  ("thalidomide", "other", "ISMP high-alert: pregnancy-contraindicated", False, "causes birth defects"),
  ("lenalidomide", "other", "ISMP high-alert: pregnancy-contraindicated; oral chemo", False, "causes birth defects"),
  ("rivastigmine", "other", SPS_ + " (rivastigmine patches)", ["patch"], "patches differ"),
  ("methylphenidate", "other", SPS_ + " (methylphenidate MR)", "sr", "MR release ratios differ"),
  ("gentamicin", "other", "IDSA 2023 (aminoglycoside TDM)", ["injection"], "needs blood-level monitoring"),
  ("amikacin", "other", "IDSA 2023 (aminoglycoside TDM)", ["injection"], "needs blood-level monitoring"),
  ("tobramycin", "other", "IDSA 2023 (aminoglycoside TDM)", ["injection"], "needs blood-level monitoring"),
  ("streptomycin", "other", "IDSA 2023 (aminoglycoside TDM)", ["injection"], "needs blood-level monitoring"),
  ("netilmicin", "other", "IDSA 2023 (aminoglycoside TDM)", ["injection"], "needs blood-level monitoring"),
  ("kanamycin", "other", "IDSA 2023 (aminoglycoside TDM)", ["injection"], "needs blood-level monitoring"),
  ("colistin", "other", "IDSA 2023 (colistin dosing units, nephrotoxicity)", True, "dosing-unit confusion"),
]
for _n in ["beclometasone", "tiotropium", "budesonide", "formoterol", "arformoterol", "salmeterol", "fluticasone", "vilanterol",
           "umeclidinium", "indacaterol", "glycopyrronium", "ipratropium", "salbutamol", "levosalbutamol"]:
    HIGH_RISK.append((_n, "other", SPS_ + " (inhaler devices differ: beclometasone pMDI, tiotropium); external review 6 Dec",
                      ["inhaler", "capsule"], "inhaler device differs by brand"))
# oral chemotherapy (ISMP chemotherapeutic agents, oral, excluding hormonal therapy): matched by name pattern
CHEMO_RE = re.compile(r"(tinib|rafenib|ciclib|parib|lisib|rafenib)$|^(capecitabine|temozolomide|cyclophosphamide|chlorambucil|melphalan|"
                      r"hydroxyurea|hydroxycarbamide|lomustine|thioguanine|tioguanine|etoposide|topotecan|thalidomide|lenalidomide|"
                      r"pomalidomide|tretinoin|procarbazine|trifluridine|tipiracil|venetoclax|ruxolitinib|tofacitinib|baricitinib|"
                      r"upadacitinib|tegafur|altretamine)$")

BIO_RE = re.compile(r"(mab\b|poetin|filgrastim|glutide|exenatide|tirzepatide|immunoglobulin|botulinum|toxina|teriparatide|somatropin|"
                    r"interferon|etanercept|follitropin|aflibercept|abatacept|ozogamacin|emtansine)")

def main(all_salts_csv, lists_dir, out_dir):
    db = load_salts(all_salts_csv)
    match = matcher(db)
    report, rx = [], {}

    def add_rx(entry, sched, src):
        hits, base = match(entry)
        report.append(dict(list="schedule_" + sched, entry=entry, base=base, matched="|".join(hits),
                           n_brands=sum(db[h] for h in hits)))
        for name in set(hits) | {base}:
            key = (name, sched)
            if key not in rx:
                rx[key] = src

    # H (individual entries, incl. INN synonyms)
    for e in open(os.path.join(lists_dir, "schedule_h_entries.txt")).read().strip().split("|"):
        add_rx(e.strip(), "H", H_SRC)
    for cls, txt in H_CLASSES.items():
        for m in parse_class(txt):
            add_rx(m, "H", f"{H_SRC}; class entry '{cls}'")
    # H1
    for line in open(os.path.join(lists_dir, "schedule_h1_entries.txt")):
        if line.startswith("#") or not line.strip(): continue
        _, e, note = line.rstrip("\n").split("|")
        add_rx(e, "H1", f"Schedule H1, Drugs Rules 1945, {note}")
    # Hydroxychloroquine: Section 26B order GSR 219(E) 26-03-2020 applies Schedule H1 sale conditions (no serial number)
    add_rx("hydroxychloroquine", "H1", "Section 26B order GSR 219(E) 26-03-2020: sale under Schedule H1 conditions")
    # Schedule H Note 6 (GSR 135(E) 16-02-2026): Schedule K serial 15 chemical contraceptives are NOT Schedule H
    for c in ["levonorgestrel", "norgestrel", "desogestrel", "centchroman", "ormeloxifene", "ethinyl estradiol", "ethinylestradiol"]:
        for k in [k for k in rx if k[1] == "H" and k[0] == c]:
            del rx[k]
    # X
    for line in open(os.path.join(lists_dir, "schedule_x_entries.txt")):
        if line.startswith("#") or not line.strip(): continue
        parts = line.rstrip("\n").split("|")
        note = parts[1] if len(parts) > 1 else "GSR 462(E) 22-06-1982"
        add_rx(parts[0], "X", f"Schedule X, Drugs Rules 1945, {note}")

    # high risk
    hr = {}
    SYSTEMIC = ["tablet", "capsule", "oral liquid", "oral drops", "injection", "granules", "suppository", "patch", "powder", "other"]
    def add_hr(entry, cat, basis, spec, note, src):
        if spec is True: forms, sr = SYSTEMIC, False
        elif spec == "sr": forms, sr = None, True
        elif isinstance(spec, list): forms, sr = spec, False
        else: forms, sr = None, False
        hits, base = match(entry)
        report.append(dict(list="high_risk", entry=entry, base=base, matched="|".join(hits),
                           n_brands=sum(db[h] for h in hits)))
        for name in set(hits) | {base}:
            if name not in hr:
                hr[name] = dict(salt=name, category=cat, note=note, reviewed_by="", source=src, basis=basis,
                                lock_forms=("{" + ",".join('"%s"' % f for f in forms) + "}") if forms else "",
                                sr_only="t" if sr else "f")
    for entry, cat, basis, spec, note in HIGH_RISK:
        src = ("DavaKavach team decision 06-12-2026 (Kundu)" if "team decision" in basis else NTI if "NTI:" in basis else MHRA if "MHRA" in basis else SPS_ if "SPS" in basis else
               "IDSA guidance 2023 (PMID 37140353)" if "IDSA" in basis else ISMP_AC if "Acute" in basis else
               "US FDA product-specific guidance (NTI)" if "FDA NTI" in basis else ISMP)
        add_hr(entry, cat, basis, spec, note, src)
    for s in db:
        if CHEMO_RE.search(s) and s not in hr:
            add_hr(s, "other", ISMP + ": oral chemotherapy (excl. hormonal)", True, "chemotherapy (topical forms not locked)", ISMP)
    for s in db:
        if BIO_RE.search(s) and s not in hr:
            add_hr(s, "other", SPS_ + ": biologics and biosimilars by brand; CDSCO similar-biologics guideline 2016 (no automatic interchange)",
                   False, "biologic: brands not interchangeable", SPS_)

    # cleanup: never put bare words/ions in the tables
    bad = {"acid", "sodium", "potassium", "calcium", ""}
    with open(os.path.join(out_dir, "rx_schedule.csv"), "w", newline="") as f:
        w = csv.writer(f); w.writerow(["salt", "schedule", "source"])
        for (s, sc), src in sorted(rx.items()):
            if s not in bad: w.writerow([s, sc, src])
    with open(os.path.join(out_dir, "high_risk_salts.csv"), "w", newline="") as f:
        cols = ["salt", "category", "note", "reviewed_by", "source", "basis", "lock_forms", "sr_only"]
        w = csv.DictWriter(f, cols); w.writeheader()
        for s in sorted(hr):
            if s not in bad: w.writerow(hr[s])
    with open(os.path.join(out_dir, "rules_match_report.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, ["list", "entry", "base", "matched", "n_brands"]); w.writeheader()
        w.writerows(report)
    print(f"rx_schedule rows {sum(1 for k in rx if k[0] not in bad)}, high_risk rows {sum(1 for k in hr if k not in bad)}")
    print("entries with no DB match:", sum(1 for r in report if not r["matched"]))

if __name__ == "__main__":
    main(*sys.argv[1:4])
