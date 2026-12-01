#!/usr/bin/env bash
# One-shot backend deployment for the live Supabase project. Run it on your own computer, from the
# repository root, with the Supabase CLI installed and logged in (`supabase login`).
#   bash scripts/deploy-backend.sh
# It applies pending database migrations (e.g. the whiteboards table), allows the web app's origin to
# call the AI gateway from the browser, and deploys the ai-gateway Edge Function. It never asks for
# or stores an AI provider key: set that yourself (see the last message).
set -euo pipefail

REF="qpksgdxblvcfmzorvopf"
ORIGIN="https://lughati-king.vercel.app"

cd "$(dirname "$0")/.."
command -v supabase >/dev/null || { echo "Install the Supabase CLI first: https://supabase.com/docs/guides/cli"; exit 1; }

echo "==> Linking the project $REF"
supabase link --project-ref "$REF"

echo "==> Applying pending migrations (asks for the database password)"
supabase db push

echo "==> Allowing the web app origin for the AI gateway"
supabase secrets set AI_ALLOWED_ORIGINS="$ORIGIN"

echo "==> Deploying the ai-gateway function"
supabase functions deploy ai-gateway

cat <<'NEXT'

Done. To switch the AI helpers on:
  1. Set the provider secrets (any OpenAI-compatible API: base URL + key), for example:
       supabase secrets set OPENCODE_ZEN_BASE_URL="https://<provider>/v1" OPENCODE_ZEN_API_KEY="<key>"
     (type the key only in your own terminal; never commit it)
  2. Open https://lughati-king.vercel.app/admin, sign in with an admin account, then register,
     verify and enable a model and route the six tasks to it (docs/AI_MODEL_REGISTRY.md).
NEXT
