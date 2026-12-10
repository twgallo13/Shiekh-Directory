# Store Landing Page Feed Data Dictionary

This document defines each field in the public feed (`/api/public-profile/v1/stores`).

## Envelope Fields

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `contractVersion` | string | Yes | Always `public-profile.v1`. Readers must ignore unknown fields. |
| `generatedAt` | string | Yes | ISO 8601 timestamp when this response was generated. |
| `companyTiles` | array | Yes | Company-wide link tiles. May be empty. |
| `brand` | object | No | Company brand assets. Added in P3. |
| `brand.logoUrl` | string | No | URL to the company logo image. Served from `https://directory.shiekh.store/store-assets/<assetId>`. Omitted when no custom logo is uploaded (use falcon default). |
| `findStoreUrl` | string | No | Company find-a-store page URL. Omitted when not set. |
| `defaultStoreImageUrl` | string | No | Company default store image URL. Omitted when not set. |
| `stores` | array | Yes | Array of store objects. |

## Store Fields (page enabled)

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `storeNumber` | string | Yes | Store number (e.g., "001", "42"). |
| `status` | string | Yes | "Active" or "Temporarily Closed". |
| `pageEnabled` | boolean | Yes | Always `true` for page-on stores. |
| `updatedAt` | string | No | ISO 8601 timestamp of last update. |
| `name` | string | Yes | Store name, max 100 chars. |
| `mallOrCenterName` | string | No | Mall or center name, max 100 chars. |
| `address` | object | Yes | Store address. |
| `address.street` | string | Yes | Street address, max 120 chars. |
| `address.suite` | string | No | Suite/unit, max 40 chars. |
| `address.city` | string | Yes | City, max 80 chars. |
| `address.state` | string | Yes | State, max 40 chars. |
| `address.zip` | string | Yes | ZIP code, max 20 chars. |
| `timeZone` | string | Yes | IANA timezone (e.g., "America/Los_Angeles"). |
| `phone` | string | No | Public phone number. Omitted when `phonePublic` is false. |
| `hours` | object | No | Store hours. `null` when not set. |
| `hours.weekly` | object | Yes | Hours for each day of the week. |
| `hours.exceptions` | array | Yes | Holiday and special hours. |
| `temporaryClosure` | object | No | Active closure information. `null` when not closed. |
| `temporaryClosure.publicExplanation` | string | Yes | Public-safe closure reason. |
| `temporaryClosure.reopensOn` | string | No | YYYY-MM-DD reopen date. |
| `reviewUrl` | string | No | Google review link. `null` when not set. |
| `websiteUrl` | string | No | Store website URL. `null` when not set. |
| `magentoStoreId` | string | No | Magento store ID. `null` when not set. |
| `photoUrl` | string | No | Store photo URL. Added in P3. Served from `https://directory.shiekh.store/store-assets/<assetId>`. Omitted when no custom photo is uploaded. |

## Store Fields (page disabled)

When `pageEnabled` is `false`, only these fields are returned:

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `storeNumber` | string | Yes | Store number. |
| `status` | string | Yes | "Active" or "Temporarily Closed". |
| `pageEnabled` | boolean | Yes | Always `false`. |
| `name` | string | Yes | Store name. |
| `address` | object | Yes | Only `city` and `state`. |
| `reviewUrl` | string | No | Google review link. |
| `websiteUrl` | string | No | Store website URL. |

## Store Fields (retired)

Retired stores return only:

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `storeNumber` | string | Yes | Store number. |
| `status` | string | Yes | Always "Retired". |
| `name` | string | Yes | Store name. |

## Image URL Rules

All image URLs from this feed:

1. Are served from `https://directory.shiekh.store/store-assets/<assetId>`
2. Are public (no sign-in or API key required)
3. Use format PNG, JPEG, or WebP only (never SVG, GIF, or PDF)
4. Are 900 KB or less
5. Have `Content-Type` matching the actual image format
6. Have `X-Content-Type-Options: nosniff`
7. Have `Cache-Control: public, max-age=31536000, immutable`
8. Are immutable (every upload/replacement gets a new asset ID)

A deleted or unknown asset ID returns HTTP 404 (never a redirect or sign-in page).

## Versioning

- `contractVersion` stays `public-profile.v1` for all additive changes.
- Readers must ignore unknown fields and unknown block types.
- A breaking change would require a parallel `/v2` path.
