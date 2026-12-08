# Store counter testing and deployment

## Handoff for the next maintainer or coding agent

The store UI, database transactions, and Vercel-compatible Web Push dispatch are implemented. Deployment, migration of the team's Neon database, and real Android lock-screen delivery have yet to be verified. If asked to continue deployment work, confirm the intended Vercel project and Neon environment with the project owner if they are unspecified. Ask whether they want a live Android test and who has access to the handset. Keep database credentials, operator links, and VAPID private keys in the team's established secret storage.

This checkout has no patient hold-creation or retry endpoint. The hosted demo creates a synthetic request and offers it to ranked stores through the authenticated dispatch endpoint. To integrate patient requests, validate the order, create it with `queueStoreOffers(client, requestId, rankedPlaceIds)` inside the transaction, then schedule `after(() => runStoreOffers(requestId))` after commit. Set the route's duration to 90 seconds for up to three 20-second offers. The existing-request dispatch endpoint sends a push for the current active offer and does not create or advance an offer queue. Keep patient polling and retry as separate integration work, including support for the `unfulfilled` status and exclusion of the store that released the old hold.

## Vercel and Neon

1. Deploy the revision containing the store backend to the intended Vercel environment with `web/` as the project root. Apply `009_store_auth.sql`, `010_store_followup.sql`, and `011_store_offer_queue.sql` to that environment's database after its normal schema. Use `008_demo_store.sql` to create a simulated store if the demo database needs one.
2. Set `DATABASE_URL`, `STORE_SESSION_KEY`, `ADMIN_SECRET`, `VAPID_SUBJECT`, `VAPID_PUBLIC_KEY`, and `VAPID_PRIVATE_KEY` as server-side environment variables. Generate independent random 32-byte values for the session and admin keys. Use `npx web-push generate-vapid-keys` for the VAPID pair and use the project's real contact for the subject. Keep the VAPID pair stable across deployments.
3. Use `DEMO_MODE=1` only where you want an administrator to create synthetic requests. The demo route checks that the target store is marked simulated. For a normal deployment, patient request creation should call dispatch after commit.
4. Open the store on the final HTTPS hostname in Android Chrome and enable notifications. Lock the phone, then trigger a demo request with the host and store ID for the test environment. The endpoint sends from the Next.js server. No standalone worker is required.

```powershell
$storeBase = 'https://YOUR-VERCEL-HOST'
$headers = @{ Authorization = "Bearer $env:ADMIN_SECRET" }
Invoke-RestMethod -Uri "$storeBase/api/internal/store-push" -Method Post `
  -Headers $headers -ContentType 'application/json' `
  -Body (@{ demo_store_uid = 'LKO-01' } | ConvertTo-Json)
```

Use an admin secret already loaded into that terminal through the team's secret manager. The response reports the request ID and counts for attempted, sent, failed, and expired subscriptions. `sent` means the browser's push service accepted the message. Android's lock screen and notification sound still require a real-phone smoke test. If a send fails, an operator can retry the same `request_id` after the 30-second retry window and before the five-minute request expires. Already recorded deliveries are skipped and each subscription gets at most three dispatch attempts. There is currently no scheduled retry service.

## Local simulation

1. Start the app from `web/` with the local `davakavach_store_test` database and migrations from the [README](../README.md#run-the-store-integration-tests). The local app and your terminal should use the same `ADMIN_SECRET`. From `web/`, run `npm.cmd run store:preview -- --links-only` to print both store links without starting the countdown.
2. Open `DK-LOCAL` in your usual browser and `DK-BACKUP` in another browser profile or private session. Set a four-digit PIN on the first visit to each and sign in. Two tabs in one profile share the store session.
3. Tap **Test sound**, then **Start shift** on both counters. Run `npm.cmd run store:preview` and leave the first store unanswered. It should chime every three seconds, disappear when its 20 seconds end, and then ring at the backup store until the backup replies or its 20 seconds end.
4. Run `npm.cmd run test:store` from the project folder. The tests use the disposable database, exercise two stores and simultaneous writes, and clean up their own rows. For full coverage, set all three VAPID variables and `ADMIN_SECRET` on the local app and run it with `DEMO_MODE=1`.

## Endpoint checklist

Use the browser **Network** tab while you operate the counter to see the API response and its status. Expected failures are part of the test.

| Endpoint | How to test | Expected result |
| --- | --- | --- |
| `GET /api/health` | Open the path in the same browser. | `200`, `ok: true` and a database timing. |
| `POST /api/store/pin` | Set a PIN on the first visit. Repeat the setup on the same store. | `201` the first time and `409` on repeat. |
| `POST /api/store/login` | Sign in with the correct credentials. For lockout, use the automated test or a separate test store. | `200` sets the session cookie. Incorrect credentials give `401`. The fifth wrong PIN gives `423`. |
| `GET /api/store/alerts` | Start a shift and seed a request from a second terminal. | `200` lists that store's pending requests and active holds. The open counter rings, **Mute for 1 minute** pauses the chime, and responding clears the pending alert. A signed-out request gives `401`. |
| `POST /api/store/reply` | Accept one request and mark another out of stock. Run the integration suite for the two-store race and multi-item replies. | Accept returns a pickup token. Out of stock records an answer. A race produces one token, and retries avoid duplicate shortage counts. |
| `GET /api/store/holds/{token}` | Copy a token from an accepted request and look it up in the pickup pane. | The signed-in store sees the items and status. An unknown token or one belonging to another store gives `404`. |
| `POST /api/store/holds/{token}/collect` | Use **Mark collected** on an active hold and look the same token up again. | It reads `collected`. An expired or unfulfilled hold gives `409`. |
| `POST /api/store/holds/{token}/unfulfilled` | Accept a new request, select **Can’t fulfil hold**, and confirm. Look the token up again. | It reads `unfulfilled`. The old token cannot be collected. An already collected token cannot be invalidated. |
| `POST /api/store/stock` | Use the signed-in browser console example below on the local simulation. Run the integration suite to check the stored expiry. | `200`. The latest availability lasts six hours. Existing holds retain their status. |
| `GET /api/store/push` | While signed in, open the endpoint on the same site. | `200` with the public VAPID key when configured. A signed-out request gives `401`. |
| `POST /api/store/push` | On Android Chrome over HTTPS, tap **Enable phone notifications** and allow the prompt. | `200` registers this device for this store. The integration suite also checks access controls. |
| `DELETE /api/store/push` | Tap **Turn off phone notifications**, then seed another request. | `200` removes the subscription for this store. This device receives no new push until re-enabled. |
| `POST /api/internal/store-push` | Run the local preview command with the admin key, or run the PowerShell request above against the hosted demo. To re-dispatch an existing request, send `request_id` instead of `demo_store_uid`. | `201` creates a demo request and reports delivery. `200` dispatches an existing request. An incorrect bearer key gives `401`. The integration suite checks concurrent dispatch deduplication. |
| `POST /api/store/logout` | Sign out, then reload the alerts endpoint. | `200` clears the browser cookie. Alerts return `401` until sign-in. |

From the **signed-in local store tab**, this sets the synthetic item's stock status. Run it again with `false` to exercise the out-of-stock update.

```js
await fetch("/api/store/stock", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ salt_key: "simulated item 10mg | tablet", in_stock: true }),
}).then(async (res) => ({ status: res.status, body: await res.json() }));
```

For an Android physical-phone test before deploy, open the local app through a temporary trusted HTTPS address and subscribe on that hostname. Test the foreground chime and the locked-screen notification independently. Subscribe again on the Vercel hostname after deployment.
