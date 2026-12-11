"""Cliente de Gemini (google-genai). Import perezoso: solo se carga si hay GEMINI_API_KEY."""

from core import config


def is_configured() -> bool:
    return bool(config.gemini_api_key())


def generate(contents: str, *, json_mode: bool = False) -> str:
    """Devuelve el texto de la respuesta. Lanza la excepción del SDK si falla."""
    from google import genai

    client = genai.Client(api_key=config.gemini_api_key())
    kwargs = {"config": {"response_mime_type": "application/json"}} if json_mode else {}
    resp = client.models.generate_content(model=config.gemini_model(), contents=contents, **kwargs)
    return resp.text or ""
