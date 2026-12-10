# Changelog: `public-profile.v1`

Every contract change is listed here with its date and whether it is **additive** (old readers keep working) or **breaking** (needs a new path and label).

## 2026-12-09: store links, link spots and Customer Service (additive)

- Envelope: new `linkGridMax` (3, 6, 9 or 12; readers use 9 when missing or out of range) and `customerService { phone, email }`.
- Page-on store: new `blocks[]` with every button in page order (types `review`, `shop`, `link`; scope `company` or `store`) and a `status` worked out in the store's time zone. Sent only when a store changed its buttons.
- Old readers keep working: nothing was removed or renamed. Classification: **additive**.

## 2026-12-08: documentation of the current feed (no behavior change)

- Added this folder: OpenAPI, JSON Schemas, examples, data dictionary, reader guide.
- Added golden-output and staff-leak tests so the feed cannot change or leak by accident.
- **Behavior change (error handling only):** if the Directory cannot check a key's rate limit, it now refuses the request with `503` `rate_limit_unavailable` and a `Retry-After` header instead of letting it through. Readers that keep their last good copy on any non-200 are unaffected. Classification: not a data change.

## Earlier

- `public-profile.v1` was introduced for the Dynamic QR store page. See `docs/storepage-pilot/PLAN.md` for its history.
