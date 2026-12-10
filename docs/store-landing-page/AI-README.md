# Directory public store feed: read this first (for people and AI)

This is everything you need to read the Directory's public store feed without asking anyone.
The machine-readable contract is [`openapi.json`](openapi.json). Field-by-field detail is in
[`DATA-DICTIONARY.md`](DATA-DICTIONARY.md). Example responses (made-up data) are in [`examples/`](examples/).
Every change to the contract is logged in [`CHANGELOG.md`](CHANGELOG.md).

> Status: this folder describes the feed **as it works today** (`contractVersion` = `public-profile.v1`).
> Nothing here is a promise about future fields. Future additions will be additive and logged in the changelog.

## What the Directory owns

The Shiekh Directory is the source of truth for store facts used on the public store page:
store number, name, status, address, time zone, public phone, weekly hours, hour exceptions,
temporary closures, the Google review link, the store website link, the Magento store id,
and the company-wide buttons ("company tiles") and default links an Admin saved.
Other apps read this feed. They never write back to it.

## What the feed never contains

Only information that is safe to show the public is returned. Staff records never go through this feed:
no staff or manager names, personal or work emails, personal phones, user ids, notes, store inbox
addresses, custom fields, corrections, or who changed what. The server builds each field by name
(it never copies a whole record), and an automated leak test runs on every change.

## Endpoints

| Method and path | Returns |
|---|---|
| `GET /api/public-profile/v1/stores` | Every store, sorted by store number, plus company-wide buttons and default links |
| `GET /api/public-profile/v1/stores/{storeNumber}` | The same envelope with exactly one store. `storeNumber` is digits only; leading zeros matter |

Base URL: `https://directory.shiekh.store`. Both routes are read-only and take no query parameters.
Planned stores and non-store locations are never returned; asking for one is the same `404` as an unknown store.

## How to sign in

Send `Authorization: Bearer <key>`. The key is a Directory API key that has **only** the
`public-profile:read` scope and a rate limit. The limit is set per key, and the default is 60 requests per minute. Read the `X-RateLimit-Limit` header on a response to see this key's limit.
Example placeholder only: `shk_EXAMPLE_NOT_A_REAL_KEY`.

- Keep the key in your server-side secret store. Never put it in a URL, a browser bundle, a repo, a doc or a chat.
- Each app gets its own key, so one can be revoked without touching the others. Keys are created by an Admin in the Directory, and only with the owner's approval.
- This key gets `403` on every other Directory API, and other keys get `403` here.

## Rules for readers

1. **Refresh about every 15 minutes.** That is far inside the rate limit. One refresh is 1 list call plus a few detail calls.
2. **Never treat an error as empty data.** On any non-200 answer, keep serving your last good copy.
3. **Responses are `Cache-Control: no-store`.** Do not cache them in a shared cache. Keep your own copy.
4. **Ignore fields you do not know.** New fields and new shapes are added without changing `contractVersion`.
5. **Only accept `contractVersion` equal to `public-profile.v1`.** A breaking change would use a new path and a new label, announced in advance.
6. **Links are https only.** The server checks every link and returns `null` (or leaves the field out) when a saved link fails the check. Do not rebuild or "fix" links.
7. **A store with its page off sends fewer fields** (see the three shapes below). Do not guess the missing ones.
8. **Unknown hours are not "closed".** A weekly day with `"unknown": true` means the store has not saved hours for that day.
9. **Link grid:** 3 buttons per row, at most `linkGridMax` spots (use `9` if it is missing or not 3, 6, 9 or 12). With more buttons than that, the last spot is **More**, which opens the rest in place with **Less** at the end. When a store sends `blocks[]`, it is the full button list in page order (review, shop, company and store links); show only `status` `active`, and ignore block types you do not know. When `blocks` is missing, build the buttons from `reviewUrl`, `magentoStoreId` and `companyTiles` as before.
10. **Customer Service** (`customerService`) is a full-width row below the grid, never a grid button. Tap opens **Call / Email / Cancel**; with an empty `phone`, show **Email** only.
11. **No secrets in logs, docs or tickets.** Quote the `X-Request-ID` response header when you ask for help.

## The three store shapes

| Shape | When | Fields |
|---|---|---|
| Page on | `pageEnabled` is `true` | `storeNumber`, `status`, `pageEnabled`, `updatedAt`, `name`, `mallOrCenterName`, `address` (street, suite, city, state, zip), `timeZone`, `phone` (only if the store made it public), `hours`, `temporaryClosure`, `reviewUrl`, `websiteUrl`, `magentoStoreId` |
| Page off (also: no page settings yet) | `pageEnabled` is `false` | `storeNumber`, `status`, `pageEnabled`, `name`, `address` (city and state only), `reviewUrl`, `websiteUrl` |
| Retired | status is `Retired` | `storeNumber`, `status`, `name` |

`status` is `Active`, `Temporarily Closed` (a closure is in effect now), or `Retired`.

## Errors

Every error has the same JSON shape: `{ "error": { "code", "message", "requestId" } }`.

| Status | `code` | Meaning | What to do |
|---|---|---|---|
| 400 | `invalid_store_number` | Store number is not digits only | Fix the request |
| 401 | `invalid_token` | Missing, wrong, revoked or unknown key. A temporary server-side error can also return this, so it is not always a bad key | Check your key; keep your last good copy and retry later with back-off |
| 403 | `insufficient_scope` | Key lacks `public-profile:read` (or has other scopes this route does not accept) | Ask for a correct key |
| 403 | `client_paused` | The key is paused | Wait; ask the Directory owner |
| 404 | `store_not_found` | No such store (also planned stores and non-stores) | Remove it from your copy only if the list also stops showing it |
| 429 | `rate_limit_exceeded` | Over the per-minute limit | Wait `Retry-After` seconds; keep your last good copy |
| 503 | `rate_limit_unavailable` | The Directory could not check the limit and refused on purpose | Wait `Retry-After` seconds; keep your last good copy |
| 500 | `internal_error` | Unexpected server error | Retry later; keep your last good copy |

Rate limit headers on answers: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` (Unix seconds).

## Made-up examples only

All examples in this folder use made-up data: stores 9001 to 9003, `example.test` style names, 555 phone numbers,
and the placeholder key `shk_EXAMPLE_NOT_A_REAL_KEY`. Do not put real keys, staff data, addresses, phones or emails in this folder.
The test suite (`npm test`) fails if a key-shaped string appears here.
