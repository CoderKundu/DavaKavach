"""Canonical (current) UP district names. Old/variant spellings -> current name."""
CANON = {
    "allahabad": "prayagraj", "faizabad": "ayodhya", "jyotiba phule nagar": "amroha", "j p nagar": "amroha",
    "kashi ram nagar": "kasganj", "kanshiram nagar": "kasganj", "sant ravidas nagar": "bhadohi",
    "sant ravidas nagar (bhadohi)": "bhadohi", "bhadohi": "bhadohi", "lakhimpur kheri": "kheri",
    "mahamaya nagar": "hathras", "c s m nagar": "amethi", "csm nagar": "amethi", "bagpat": "baghpat",
    "bulandshahar": "bulandshahr", "kushinagar": "kushi nagar", "maunathbhanjan": "mau", "mau": "mau",
    "sant kabir nagar": "sant kabeer nagar", "shrawasti": "shravasti", "unnav": "unnao",
    "panchsheel nagar": "hapur", "bhim nagar": "sambhal", "prabudh nagar": "shamli",
    "gautam buddha": "gautam buddha nagar", "mahrajganj": "maharajganj", "siddharthnagar": "siddharth nagar",
    "bara banki": "barabanki", "rae bareli": "rae bareli", "raebareli": "rae bareli",
}
def canon(name):
    n = " ".join(str(name).lower().replace(".", " ").split())
    return CANON.get(n, n)
