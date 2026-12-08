# DavaKavach WhatsApp: Meta test number setup (prep, 7 Dec 2026)

Setup only. No bot code before 8 Dec. The bot is built on site on the morning of 9 Dec.
Secrets go ONLY in `D:\davakavach hackathon\secrets\whatsapp.env` (already created, with a verify token filled in). Never paste them into project files or chat.

Checked against Meta's current docs on 7 Dec 2026: [Get started](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started), [Webhook endpoint](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint), [Pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing), [About the platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform), [Templates](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview).

---

## Part A. Account and app (about 15 min)

1. Go to **developers.facebook.com** and log in with your Facebook account. If asked, finish developer registration (verify phone and email).
2. **My Apps → Create App.** Name: `DavaKavach`. Contact email: yours.
3. Use case: pick **"Connect with customers through WhatsApp"**. Next.
4. Business portfolio: create a new one called `DavaKavach (hackathon)`. Click **Create app**.
5. You land on **Use cases → Customize → Connect on WhatsApp → Quickstart**. Click **Start using the API**.
6. When asked for a messaging account, choose **Create a WhatsApp Business account** (the test one). Meta creates a test WhatsApp Business Account (WABA) and a **test phone number** (a +1 555 number) for you.
7. Open **API Setup**. Copy into `whatsapp.env`:
   - `WA_PHONE_NUMBER_ID` (Phone number ID of the test number, not the number itself)
   - `WA_WABA_ID` (WhatsApp Business Account ID)
   - `WA_TEST_NUMBER` (the +1 555 ... number)
   - `WA_GRAPH_VERSION` (the `vNN.0` in the sample curl URL)
8. **App settings → Basic:** copy `WA_APP_ID` and `WA_APP_SECRET` (click Show). The app secret is what verifies the `X-Hub-Signature-256` header on every webhook.

## Part B. Recipient numbers (about 10 min)

A test number can only message numbers on its allow-list (shown as up to 5 in the dashboard), and nobody else can message it. Plan the 5 slots:

| Slot | Who | Why |
|---|---|---|
| 1 | Kundu | dev + backup demo |
| 2 | Teammate (Backend + data) | tests webhook |
| 3 | Teammate (Frontend + demo) | tests the demo flow |
| 4 | **Demo phone** (the one shown on stage / in the video) | patient |
| 5 | Spare | a judge who wants to try it, or a replacement |

9. In **API Setup → To**, click **Manage phone number list → Add**. Enter each number with +91. Each person gets a WhatsApp code and types it in. Do teammates over a call so codes arrive while you are on the page.
10. Send the **hello_world** test from the dashboard to each number. It must arrive. Then **reply "hi"** from each phone. That opens the 24 h window, which lets us send free-form (non-template) messages.

## Part C. Permanent token (about 10 min)

The token shown on API Setup is **temporary** (it expires within about a day). Don't build on it.

11. Go to **business.facebook.com → Settings → Users → System users → Add**. Name `dk-bot`, role **Admin**.
12. **Assign assets:** the `DavaKavach` app → **Manage app (full control)**; the WhatsApp account → **Manage WhatsApp Business accounts (full control)**.
13. **Generate token:** app `DavaKavach`, expiry **Never**, permissions `whatsapp_business_messaging`, `whatsapp_business_management`, `business_management`.
14. Paste into `WA_ACCESS_TOKEN`. Meta shows it once only. If it leaks, revoke it in the same screen and make a new one.
15. Test from your laptop (PowerShell, fill the 3 values):
    ```
    curl.exe -X POST "https://graph.facebook.com/<WA_GRAPH_VERSION>/<WA_PHONE_NUMBER_ID>/messages" -H "Authorization: Bearer <WA_ACCESS_TOKEN>" -H "Content-Type: application/json" -d "{\"messaging_product\":\"whatsapp\",\"to\":\"91XXXXXXXXXX\",\"type\":\"text\",\"text\":{\"body\":\"DavaKavach test\"}}"
    ```
    Works only to a number that replied in the last 24 h (step 10). If it fails with a window error, reply "hi" again from that phone.

## Part D. Message templates (submit today, about 15 min)

Review can take up to 24 h, so submit on 7 Dec. Category **Utility** (tied to the user's own request, no promotion). Languages: **Hindi (hi)** and **English (en)**. Every variable needs a sample value. Don't start or end the body with a variable.

**`dk_hold_ready`** (patient: medicine held)
> आपकी दवा {{1}} पर रखी गई है। टोकन: {{2}}। {{3}} तक काउंटर पर यह टोकन दिखाएँ। — DavaKavach
> Samples: `Jan Aushadhi Kendra, Aliganj` · `DK-7KQ4` · `5:30 PM`
> English: "Your medicine is on hold at {{1}}. Token: {{2}}. Show this token at the counter by {{3}}. — DavaKavach"

**`dk_hold_expiring`** (patient: hold about to lapse)
> आपका टोकन {{1}} {{2}} पर समाप्त होगा। दवा लेने के लिए {{3}} जाएँ। — DavaKavach
> Samples: `DK-7KQ4` · `5:30 PM` · `Jan Aushadhi Kendra, Aliganj`

**`dk_store_request`** (store: new hold request), with quick-reply buttons **हाँ, है** / **नहीं है**
> नई होल्ड रिक्वेस्ट: {{1}}। कृपया 10 मिनट में स्टॉक बताएँ। — DavaKavach
> Sample: `Paracetamol 500 mg tablet × 10`

If Meta recategorizes one as Marketing, reword it to be plainer (remove any "save money" wording) and resubmit.

## How messages are charged (and why the demo costs ₹0)

- **Test numbers don't need a payment method** to send templates (Meta: "relaxed messaging limits").
- **Patient flow fits inside the 24 h window.** The patient messages first (photo of the prescription), so every reply, including the DK token and the 2 h expiry reminder, is a **free-form service message**. No template needed in the main demo path.
- Templates are only the fallback: a patient who hasn't written in 24 h, or a store that never messaged the bot. In our design the store gets its alert on `/store` (looping sound), so WhatsApp for stores is optional.
- Pitch facts (Meta pricing page): per-message pricing since 1 Jul 2025; first **1,000 service messages per number per month are free**; from 1 Oct 2026 service and in-window utility messages beyond that are charged, **but eligible governments and non-profits keep free service messages through 31 Dec 2027**. India accounts must bill in INR by 31 Dec 2026. A real deployment would use a verified government number with a display name, not the +1 555 test number.

## Part E. Webhook plan (built on site, 9 Dec morning)

Nothing to do in the dashboard until the endpoint exists. On 9 Dec:

1. Endpoint: `https://<vercel-app>/api/wa/webhook` (Next.js route handler, Node runtime, region sin1).
2. **GET** (verification): if `hub.mode == "subscribe"` and `hub.verify_token == WA_VERIFY_TOKEN`, return `hub.challenge` as plain text with 200; else 403.
3. **POST** (events): compute HMAC-SHA256 of the **raw body** with `WA_APP_SECRET`, compare to the `X-Hub-Signature-256` value after `sha256=`; reject on mismatch. Return 200 fast and do work after (Meta retries failed POSTs for up to 7 days and can send duplicates, so dedupe on message `id`).
4. Dashboard: **Use cases → Customize → Configuration** → Callback URL + Verify token (from `whatsapp.env`) → **Verify and save** → subscribe the **`messages`** field (incoming messages + delivery statuses).
5. Valid HTTPS needed (Vercel's is fine; self-signed is refused). The app can stay in Development mode for the test number.
6. Prescription photo: the webhook gives a media `id`; GET `/<version>/<media-id>` with the token for a URL, then download it with the same Bearer token, then reuse `/api/read`.
7. Env vars to add on Vercel from `whatsapp.env`: `WA_PHONE_NUMBER_ID`, `WA_ACCESS_TOKEN`, `WA_APP_SECRET`, `WA_VERIFY_TOKEN`, `WA_GRAPH_VERSION`.

## Done checklist (by tonight)

- [ ] App created, test WABA + test number exist; IDs and app secret in `whatsapp.env`
- [ ] 4–5 recipient numbers verified, hello_world received on each
- [ ] System user token (Never expiry) in `whatsapp.env`; curl text test works
- [ ] 3 templates submitted in hi + en (approval checked 8 Dec morning)
- [ ] Demo phone charged and logged in to WhatsApp; it replied "hi" on 9 Dec before the demo (reopens the 24 h window)
