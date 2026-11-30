from threads_analyzer.insights import pick_gemini_model


def m(name, methods=("generateContent",)):
    return {"name": "models/" + name, "supportedGenerationMethods": list(methods)}


def test_picks_newest_stable_flash():
    models = [m("gemini-2.0-flash"), m("gemini-3.5-flash"), m("gemini-3.8-flash-preview"),
              m("gemini-3.5-flash-lite"), m("gemini-3.5-pro"), m("text-embedding-004", ["embedContent"])]
    assert pick_gemini_model(models) == "gemini-3.5-flash"


def test_candidate_order_includes_flash_lite_as_third_choice():
    from threads_analyzer.insights import _gemini_candidates
    models = [m("gemini-3.8-flash"), m("gemini-3.7-flash"), m("gemini-3.6-flash"), m("gemini-3.5-flash-lite"),
              m("gemini-3.8-flash-preview")]
    assert _gemini_candidates(models)[:3] == ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.5-flash-lite"]


def test_falls_back_when_no_stable_flash():
    assert pick_gemini_model([m("gemini-9-pro")]) == "gemini-9-pro"


def test_retries_then_falls_back_to_next_model(monkeypatch):
    import io, json, urllib.error
    from threads_analyzer import insights
    from threads_analyzer.config import Settings

    calls = []

    def fake_urlopen(req, timeout=0):
        url = req.full_url
        calls.append(url)
        if url.endswith("pageSize=200"):
            return io.BytesIO(json.dumps({"models": [m("gemini-3.8-flash"), m("gemini-3.5-flash")]}).encode())
        if "gemini-3.8-flash" in url:
            raise urllib.error.HTTPError(url, 503, "busy", {}, None)
        return io.BytesIO(json.dumps({"candidates": [{"content": {"parts": [{"text": "[]"}]}}]}).encode())

    monkeypatch.setattr(insights.urllib.request, "urlopen", fake_urlopen)
    s = Settings(); s.gemini_api_key = "k"; s.llm_model = None
    assert insights._gemini_generate("p", s, sleep=lambda x: None) == "[]"
    assert sum("3.8-flash:generate" in c for c in calls) == 3  # retried 3 times
    assert any("3.5-flash:generate" in c for c in calls)       # then next model


def test_timeout_moves_to_next_model(monkeypatch):
    import io, json
    from threads_analyzer import insights
    from threads_analyzer.config import Settings

    calls = []

    def fake_urlopen(req, timeout=0):
        url = req.full_url
        calls.append(url)
        if url.endswith("pageSize=200"):
            return io.BytesIO(json.dumps({"models": [m("gemini-3.8-flash"), m("gemini-3.5-flash")]}).encode())
        if "gemini-3.8-flash" in url:
            raise TimeoutError("The read operation timed out")
        return io.BytesIO(json.dumps({"candidates": [{"content": {"parts": [{"text": "[]"}]}}]}).encode())

    monkeypatch.setattr(insights.urllib.request, "urlopen", fake_urlopen)
    s = Settings(); s.gemini_api_key = "k"; s.llm_model = None
    assert insights._gemini_generate("p", s, sleep=lambda x: None) == "[]"
    assert sum("3.8-flash:generate" in c for c in calls) == 1  # no waiting twice on a slow model
    assert any("3.5-flash:generate" in c for c in calls)


def test_sends_low_thinking_and_drops_it_on_400(monkeypatch):
    import io, json, urllib.error
    from threads_analyzer import insights
    from threads_analyzer.config import Settings

    bodies = []

    def fake_urlopen(req, timeout=0):
        body = json.loads(req.data)
        bodies.append(body["generationConfig"].get("thinkingConfig"))
        if len(bodies) == 1:
            raise urllib.error.HTTPError(req.full_url, 400, "Invalid value for thinkingLevel", {}, None)
        return io.BytesIO(json.dumps({"candidates": [{"content": {"parts": [{"text": "[]"}]}}]}).encode())

    monkeypatch.setattr(insights.urllib.request, "urlopen", fake_urlopen)
    s = Settings(); s.gemini_api_key = "k"; s.llm_model = "gemini-3.8-flash"
    assert insights._gemini_generate("p", s, sleep=lambda x: None) == "[]"
    assert bodies == [{"thinkingLevel": "LOW"}, None]


def test_stops_when_time_budget_is_used_up(monkeypatch):
    import io, json, urllib.error
    from threads_analyzer import insights
    from threads_analyzer.config import Settings

    now = [0.0]
    calls = []

    def fake_urlopen(req, timeout=0):
        calls.append(timeout)
        now[0] += 60  # every call burns 60 s of the budget
        raise TimeoutError("slow")

    monkeypatch.setattr(insights.urllib.request, "urlopen", fake_urlopen)
    s = Settings(); s.gemini_api_key = "k"; s.llm_model = "gemini-3.8-flash"
    try:
        insights._gemini_generate("p", s, sleep=lambda x: None, clock=lambda: now[0])
    except TimeoutError:
        pass
    assert len(calls) == 1 and calls[0] <= 45
