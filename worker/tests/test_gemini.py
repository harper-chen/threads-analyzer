from threads_analyzer.insights import pick_gemini_model


def m(name, methods=("generateContent",)):
    return {"name": "models/" + name, "supportedGenerationMethods": list(methods)}


def test_picks_newest_stable_flash():
    models = [m("gemini-2.0-flash"), m("gemini-3.5-flash"), m("gemini-3.8-flash-preview"),
              m("gemini-3.5-flash-lite"), m("gemini-3.5-pro"), m("text-embedding-004", ["embedContent"])]
    assert pick_gemini_model(models) == "gemini-3.5-flash"


def test_falls_back_when_no_stable_flash():
    assert pick_gemini_model([m("gemini-9-pro")]) == "gemini-9-pro"
