"""
FoxGEN Pool Account Token Fetcher
===================================
Gets fresh Firebase refresh tokens for ALL pool accounts using email+password.
Accounts were registered on lovable.dev with email/password (not Google OAuth).

Usage:
  python3 get_firebase_token.py

Output:
  Prints the wrangler command to update CF Worker KV.
  Also prints the FALLBACK_ACCOUNTS block to paste into worker.js.

Requirements:
  pip install requests
"""

import requests
import json

FIREBASE_API_KEY  = "AIzaSyBQNjlw9Vp4tP4VVeANzyPJnqbG2wLbYPw"
SIGN_IN_URL       = f"https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key={FIREBASE_API_KEY}"

# ── Fill in the passwords for each pool account ───────────────────────────────
ACCOUNTS = [
    {"email": "muzabzab01@gmail.com",     "password": "YOUR_PASSWORD_HERE"},
    {"email": "muzabzabali02@gmail.com",  "password": "YOUR_PASSWORD_HERE"},
    {"email": "muktarsalisu583@gmail.com","password": "YOUR_PASSWORD_HERE"},
]
# ─────────────────────────────────────────────────────────────────────────────

results = []

for acct in ACCOUNTS:
    email = acct["email"]
    pwd   = acct["password"]

    if pwd == "YOUR_PASSWORD_HERE":
        print(f"[SKIP] {email} — fill in password first")
        continue

    try:
        r = requests.post(SIGN_IN_URL, json={
            "email":             email,
            "password":          pwd,
            "returnSecureToken": True
        }, timeout=15)
        d = r.json()

        if r.ok and d.get("refreshToken"):
            print(f"[OK]   {email}")
            print(f"       uid:           {d.get('localId')}")
            print(f"       refresh_token: {d.get('refreshToken')[:50]}...")
            results.append({
                "email":         email,
                "uid":           d.get("localId", ""),
                "refresh_token": d.get("refreshToken", "")
            })
        else:
            err = d.get("error", {}).get("message", "unknown")
            print(f"[FAIL] {email}: {err}")
            if "INVALID_PASSWORD" in err:
                print(f"       → Wrong password for this account")
            elif "EMAIL_NOT_FOUND" in err:
                print(f"       → Account not found — may have been deleted")
            elif "USER_DISABLED" in err:
                print(f"       → Account disabled by Firebase/Google")

    except Exception as e:
        print(f"[ERR]  {email}: {e}")

# ─── Print output ─────────────────────────────────────────────────────────────
if not results:
    print("\n❌ No accounts retrieved. Fill in passwords above and retry.")
else:
    print(f"\n\n✅ Got tokens for {len(results)} account(s)\n")

    print("=" * 70)
    print("STEP 1 — Run this to update CF Worker KV:")
    print("=" * 70)
    kv_json = json.dumps(results)
    print(f"\nwrangler kv:key put --binding FOXGEN_KV \"pool_accounts\" '{kv_json}'\n")

    print("=" * 70)
    print("STEP 2 — Update FALLBACK_ACCOUNTS in worker.js:")
    print("=" * 70)
    print("\nconst FALLBACK_ACCOUNTS = [")
    for a in results:
        print(f'  {{')
        print(f'    email:         "{a["email"]}",')
        print(f'    uid:           "{a["uid"]}",')
        print(f'    refresh_token: "{a["refresh_token"]}"')
        print(f'  }},')
    print("];")
    print()
