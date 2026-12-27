
import os

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

load_dotenv()

# --------------------------------------------------
# APP CONFIGURATION
# --------------------------------------------------

app = FastAPI(
    title="PAYTRACK AI API",
    version="0.2.0"
)

# Keep payment processing in test mode.
# Live payment processing is intentionally disabled.
PAYMENT_MODE = os.getenv("PAYMENT_MODE", "test").lower()

if PAYMENT_MODE != "test":
    PAYMENT_MODE = "test"

origin = os.getenv(
    "FRONTEND_ORIGIN",
    "http://localhost:5500"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)


# --------------------------------------------------
# REQUEST AND RESPONSE MODELS
# --------------------------------------------------

class AssistRequest(BaseModel):
    prompt: str = Field(
        min_length=2,
        max_length=4000
    )

    business_id: str = Field(
        min_length=10,
        max_length=64
    )


class AssistResponse(BaseModel):
    answer: str


# --------------------------------------------------
# HOME AND HEALTH CHECKS
# --------------------------------------------------

@app.get("/")
def root():
    return {
        "name": "PAYTRACK AI API",
        "status": "running",
        "version": "0.2.0"
    }


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "ai_provider": "openrouter",
        "ai_configured": bool(
            os.getenv("OPENROUTER_API_KEY")
            and os.getenv("OPENROUTER_MODEL")
        ),
        "payment_mode": PAYMENT_MODE,
        "live_payments_enabled": False
    }


# --------------------------------------------------
# SUPABASE AUTHENTICATION
# --------------------------------------------------

async def verified_user(authorization: str):
    supabase_url = os.getenv(
        "SUPABASE_URL", ""
    ).rstrip("/")

    supabase_anon_key = os.getenv(
        "SUPABASE_ANON_KEY", ""
    )

    if (
        not supabase_url
        or not supabase_anon_key
        or not authorization.startswith("Bearer ")
    ):
        raise HTTPException(
            status_code=401,
            detail="Sign-in required"
        )

    try:
        async with httpx.AsyncClient(timeout=10) as http:
            verify = await http.get(
                f"{supabase_url}/auth/v1/user",
                headers={
                    "apikey": supabase_anon_key,
                    "Authorization": authorization
                }
            )

    except httpx.RequestError:
        raise HTTPException(
            status_code=503,
            detail="Authentication service is temporarily unavailable"
        )

    if verify.status_code != 200:
        raise HTTPException(
            status_code=401,
            detail="Session expired. Please sign in again."
        )

    return supabase_url, supabase_anon_key


# --------------------------------------------------
# AI USAGE MANAGEMENT
# --------------------------------------------------

async def ai_usage_rpc(
    supabase_url: str,
    anon_key: str,
    authorization: str,
    business_id: str,
    action: str
):
    try:
        async with httpx.AsyncClient(timeout=10) as http:
            result = await http.post(
                f"{supabase_url}/rest/v1/rpc/change_ai_usage",
                headers={
                    "apikey": anon_key,
                    "Authorization": authorization,
                    "Content-Type": "application/json"
                },
                json={
                    "p_business_id": business_id,
                    "p_action": action
                }
            )

    except httpx.RequestError:
        raise HTTPException(
            status_code=503,
            detail="Could not connect to the usage service."
        )

    if result.status_code == 403:
        raise HTTPException(
            status_code=403,
            detail="You do not have access to this business workspace."
        )

    if result.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail="Could not check AI point balance."
        )

    return result.json()


@app.get("/api/ai/usage")
async def get_ai_usage(
    business_id: str,
    authorization: str = Header(default="")
):
    supabase_url, anon_key = await verified_user(
        authorization
    )

    return await ai_usage_rpc(
        supabase_url,
        anon_key,
        authorization,
        business_id,
        "status"
    )


# --------------------------------------------------
# PAYTRACK AI ASSISTANT
# --------------------------------------------------

@app.post(
    "/api/ai/assist",
    response_model=AssistResponse
)
async def ai_assist(
    payload: AssistRequest,
    authorization: str = Header(default="")
):

    supabase_url, anon_key = await verified_user(
        authorization
    )

    api_key = os.getenv("OPENROUTER_API_KEY")
    model = os.getenv(
        "OPENROUTER_MODEL",
        "openrouter/free"
    )

    if not api_key:
        raise HTTPException(
            status_code=503,
            detail="AI provider is not configured"
        )

    # Reserve one AI point before making the request.
    usage = await ai_usage_rpc(
        supabase_url,
        anon_key,
        authorization,
        payload.business_id,
        "consume"
    )

    if not usage.get("allowed"):
        raise HTTPException(
            status_code=402,
            detail=(
                f"You have used all "
                f"{usage.get('limit', 5)} AI points "
                f"on your {usage.get('plan', 'free').title()} plan. "
                "Upgrade to continue."
            )
        )

    try:
        instructions = (
            "You are PAYTRACK AI, a careful assistant for "
            "small-business invoicing and payment administration. "
            "Be concise, practical and polite. "
            "Do not claim to have sent messages, received payments, "
            "checked bank accounts, or changed records. "
            "Do not provide formal tax, legal, investment, "
            "or accounting advice. "
            "Never request passwords, card numbers, bank login "
            "credentials, or secret keys."
        )

        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "HTTP-Referer": os.getenv(
                "OPENROUTER_SITE_URL",
                "https://paytrack-ai.onrender.com"
            ),
            "X-Title": os.getenv(
                "OPENROUTER_APP_NAME",
                "PAYTRACK AI"
            )
        }

        async with httpx.AsyncClient(timeout=60) as http:
            response = await http.post(
                "https://openrouter.ai/api/v1/chat/completions",
                headers=headers,
                json={
                    "model": model,
                    "messages": [
                        {
                            "role": "system",
                            "content": instructions
                        },
                        {
                            "role": "user",
                            "content": payload.prompt
                        }
                    ]
                }
            )

        if response.status_code >= 400:
            raise RuntimeError(
                f"OpenRouter request failed ({response.status_code})"
            )

        result = response.json()

        answer = result["choices"][0]["message"]["content"]

        if not isinstance(answer, str) or not answer.strip():
            raise RuntimeError(
                "OpenRouter returned an empty response"
            )

        return AssistResponse(
            answer=answer.strip()
        )

    except Exception:
        # Refund the reserved point if the AI request fails.
        try:
            await ai_usage_rpc(
                supabase_url,
                anon_key,
                authorization,
                payload.business_id,
                "refund"
            )
        except Exception:
            pass

        raise HTTPException(
            status_code=502,
            detail="AI service could not complete the request"
        )
