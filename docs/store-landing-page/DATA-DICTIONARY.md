# Data dictionary: `public-profile.v1` (as it works today)

Owner of every field: the Shiekh Directory. Readers are read-only. "Omitted" means the key is not in the JSON at all; `null` means the key is there with no value.

## Envelope (both routes)

| Field | Type | Limits | Comes from | When it is missing |
|---|---|---|---|---|
| `contractVersion` | string | always `public-profile.v1` | fixed | never |
| `generatedAt` | string, date-time | UTC | server clock at request time | never |
| `companyTiles` | array | up to 6, in a fixed order | Admin-saved company buttons | empty array until an Admin saves a valid https link; a tile with no valid link is left out |
| `findStoreUrl` | string, https URL | hosts: shiekh.com, www.shiekh.com, qr.shiekh.store; 2048 chars | Admin-saved default | omitted when not set or not valid |
| `defaultStoreImageUrl` | string, https URL | host: qr.shiekh.store; 2048 chars | Admin-saved default | omitted when not set or not valid |
| `stores` | array of store | one item on the single route | Directory locations | never (may be empty on the list) |

## Company tile (`companyTiles[]`)

| Field | Type | Limits | Notes |
|---|---|---|---|
| `key` | string | `app`, `rewards`, `instagram`, `launch`, `card`, `returns` | fixed set |
| `label` | string | 40 chars | falls back to the key |
| `url` | string, https URL | allowed hosts: shiekh.com, www.shiekh.com, apps.apple.com, play.google.com, get-card.sunbit.com, instagram.com, www.instagram.com; 500 chars | for `app`: the iOS link, else the Android link |
| `iosUrl`, `androidUrl` | string, https URL | same hosts | `app` tile only; omitted when not set |
| `order` | integer | app 3, rewards 4, instagram 5, launch 6, card 7, returns 8 | slot on the page |

## Store, page on

| Field | Type | Limits | Comes from | When it is missing |
|---|---|---|---|---|
| `storeNumber` | string | 20 chars, digits, leading zeros kept | location record | never |
| `status` | string | `Active` or `Temporarily Closed` | location lifecycle and current closure | never |
| `pageEnabled` | boolean | `true` | store page settings | never |
| `updatedAt` | string, date-time or null | | store page settings | `null` if never recorded |
| `name` | string | 100 chars | location record | empty string if blank |
| `mallOrCenterName` | string | 100 chars | location record | empty string if none |
| `address.street` / `suite` / `city` / `state` / `zip` | string | 120 / 40 / 80 / 40 / 20 chars | location record | empty string if blank |
| `timeZone` | string | IANA name, 64 chars | location record | defaults to `America/Los_Angeles` |
| `phone` | string | E.164, 20 chars | location main phone | **omitted** unless the store marked its phone public |
| `hours` | object or null | | location weekly hours and hour exceptions | `null` when no weekly hours are saved |
| `hours.weekly.<day>` | `{ closed, intervals[], unknown? }` | `intervals` items `{ open, close }` as `HH:MM` 24-hour; an overnight interval has `close` earlier than `open` | location weekly hours | `unknown: true` when that day has no saved hours |
| `hours.exceptions[]` | `{ type, label, startDate, endDate, closed, intervals[] }` | `type` is `holiday` or `special`; `label` 60 chars; dates `YYYY-MM-DD`; sorted by start date then label | hour exceptions | empty array; invalid exceptions are left out |
| `temporaryClosure` | object or null | | closures in effect now | `null` when no closure is in effect |
| `temporaryClosure.publicExplanation` | string | 300 chars | closure record (the public explanation only; internal reasons never go out) | |
| `temporaryClosure.reopensOn` | string, date or null | `YYYY-MM-DD` | end of the closure | `null` if there is no end date |
| `reviewUrl` | string, https URL or null | Google hosts only (g.page, maps.app.goo.gl, Google Maps and write-a-review pages); no redirect links; 500 chars | store page settings | `null` when empty or not valid |
| `websiteUrl` | string, https URL or null | shiekh.com or www.shiekh.com; 500 chars | store page settings | `null` when empty or not valid |
| `magentoStoreId` | string or null | 1 to 6 digits, no leading zero | store page settings | `null` when empty or not valid |

## Store, page off (also used when a store has no page settings yet)

`storeNumber`, `status`, `pageEnabled` (`false`), `name`, `address` (**city and state only**), `reviewUrl`, `websiteUrl`. Same meaning and limits as above. Nothing else is sent: no street, hours, phone, time zone or Magento id.

## Store, retired

`storeNumber`, `status` (`Retired`), `name`. Nothing else.

## Which stores appear

Locations of kind store whose lifecycle is active or retired. Planned stores, warehouses and other non-store locations never appear. If two records share a store number, the active, most recently updated one is used.

## Errors

See [`AI-README.md`](AI-README.md#errors) and [`openapi.json`](openapi.json).
