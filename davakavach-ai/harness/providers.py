"""
One interface, two providers. Same prompt, same JSON schema.
  read_image(path, provider, model, temperature) -> (parsed_json, meta)
Stdlib only (urllib), so it runs on any laptop with Python 3.9+.
Keys come from env vars only: GEMINI_API_KEY, OPENAI_API_KEY. Never write keys to files.
Models: GEMINI_MODEL (default gemini-3.8-flash), OPENAI_MODEL (default gpt-5.4).
"""
import base64, json, mimetypes, os, time, urllib.request, urllib.error, copy
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PROMPT = (ROOT / "prompt" / "system_prompt.md").read_text(encoding="utf-8")
SCHEMA = json.loads((ROOT / "prompt" / "rx_read.schema.json").read_text(encoding="utf-8"))
USER_TEXT = "Read this image and fill the JSON."

# USD per 1M tokens (input, output). Update when prices are confirmed; used only for the cost column.
PRICES = {
    "gemini-3.8-flash": (0.30, 2.50),
    "gemini-3.5-flash-lite": (0.10, 0.40),
    "gpt-5.4": (1.25, 10.0),
    "gpt-5.4-mini": (0.25, 2.0),
}


class ProviderError(Exception):
    pass


def _post(url, body, headers, timeout=120):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json", **headers})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        raise ProviderError(f"HTTP {e.code}: {e.read().decode(errors='replace')[:800]}")


def _img(path):
    mime = mimetypes.guess_type(str(path))[0] or "image/jpeg"
    return mime, base64.b64encode(Path(path).read_bytes()).decode()


# ---------------------------------------------------------------- Gemini
def _to_openapi(s):
    """JSON Schema -> Gemini's older responseSchema dialect (fallback only)."""
    s = copy.deepcopy(s)
    def walk(n):
        if isinstance(n, dict):
            n.pop("additionalProperties", None)
            t = n.get("type")
            if isinstance(t, list):
                n["type"] = [x for x in t if x != "null"][0]
                n["nullable"] = True
            for v in n.values():
                walk(v)
        elif isinstance(n, list):
            for v in n:
                walk(v)
    walk(s)
    return s


def gemini(path, model, temperature=0.0):
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        raise ProviderError("GEMINI_API_KEY not set")
    mime, b64 = _img(path)
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    base = {
        "systemInstruction": {"parts": [{"text": PROMPT}]},
        "contents": [{"role": "user", "parts": [{"inline_data": {"mime_type": mime, "data": b64}}, {"text": USER_TEXT}]}],
    }
    gen = {"temperature": temperature, "responseMimeType": "application/json"}
    if os.environ.get("GEMINI_THINKING", "low") != "default":
        gen["thinkingConfig"] = {"thinkingLevel": os.environ.get("GEMINI_THINKING", "low")}
    try:
        r = _post(url, {**base, "generationConfig": {**gen, "responseJsonSchema": SCHEMA}}, {"x-goog-api-key": key})
    except ProviderError as e:
        if "HTTP 400" not in str(e):
            raise
        if "thinking" in str(e).lower():
            gen.pop("thinkingConfig", None)
            r = _post(url, {**base, "generationConfig": {**gen, "responseJsonSchema": SCHEMA}}, {"x-goog-api-key": key})
            return _gem_out(r)
        r = _post(url, {**base, "generationConfig": {**gen, "responseSchema": _to_openapi(SCHEMA)}}, {"x-goog-api-key": key})
    return _gem_out(r)


def _gem_out(r):
    try:
        text = "".join(p.get("text", "") for p in r["candidates"][0]["content"]["parts"] if not p.get("thought"))
    except (KeyError, IndexError):
        raise ProviderError(f"no candidate: {json.dumps(r)[:500]}")
    u = r.get("usageMetadata", {})
    return text, u.get("promptTokenCount", 0), u.get("candidatesTokenCount", 0) + u.get("thoughtsTokenCount", 0)


# ---------------------------------------------------------------- OpenAI (Responses API)
def openai(path, model, temperature=None):
    key = os.environ.get("OPENAI_API_KEY")
    if not key:
        raise ProviderError("OPENAI_API_KEY not set")
    mime, b64 = _img(path)
    detail = os.environ.get("OPENAI_IMAGE_DETAIL", "original")   # cookbook: "original" for handwriting
    body = {
        "model": model,
        "instructions": PROMPT,
        "input": [{"role": "user", "content": [
            {"type": "input_text", "text": USER_TEXT},
            {"type": "input_image", "image_url": f"data:{mime};base64,{b64}", "detail": detail}]}],
        "text": {"format": {"type": "json_schema", "name": "rx_read", "strict": True, "schema": SCHEMA}},
        "store": False,
    }
    if os.environ.get("OPENAI_REASONING_EFFORT"):
        body["reasoning"] = {"effort": os.environ["OPENAI_REASONING_EFFORT"]}
    hdr = {"Authorization": f"Bearer {key}"}
    try:
        r = _post("https://api.openai.com/v1/responses", body, hdr)
    except ProviderError as e:
        if "detail" in str(e) and detail != "high":
            body["input"][0]["content"][1]["detail"] = "high"
            r = _post("https://api.openai.com/v1/responses", body, hdr)
        else:
            raise
    text = ""
    for item in r.get("output", []):
        for c in item.get("content", []) or []:
            if c.get("type") == "output_text":
                text += c.get("text", "")
            if c.get("type") == "refusal":
                raise ProviderError("refusal: " + c.get("refusal", ""))
    u = r.get("usage", {})
    return text, u.get("input_tokens", 0), u.get("output_tokens", 0)


PROVIDERS = {"gemini": gemini, "openai": openai}
DEFAULT_MODEL = {"gemini": lambda: os.environ.get("GEMINI_MODEL", "gemini-3.8-flash"),
                 "openai": lambda: os.environ.get("OPENAI_MODEL", "gpt-5.4")}


def read_image(path, provider, model=None, temperature=0.0, retries=5):
    model = model or DEFAULT_MODEL[provider]()
    last = None
    for attempt in range(retries + 1):
        t0 = time.time()
        try:
            text, tin, tout = PROVIDERS[provider](path, model, temperature)
            data = json.loads(text)
            pin, pout = PRICES.get(model, (0, 0))
            return data, {"provider": provider, "model": model, "latency_s": round(time.time() - t0, 2),
                          "tokens_in": tin, "tokens_out": tout,
                          "cost_usd": round((tin * pin + tout * pout) / 1e6, 6)}
        except (ProviderError, json.JSONDecodeError, urllib.error.URLError, TimeoutError) as e:
            last = e
            if "HTTP 4" in str(e) and "HTTP 429" not in str(e):
                break
            time.sleep(min(30, 3 * 2 ** attempt))
    raise ProviderError(f"{provider}/{model}: {last}")
