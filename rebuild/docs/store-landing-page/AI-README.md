# Store Landing Page Feed - AI/App Reader Guide

## Overview

The Directory owns store landing page settings. Dynamic QR, ROPI, and other apps read the public feed to display store information. Staff change a store's page in one place (the Directory).

## Endpoints

```
GET /api/public-profile/v1/stores
GET /api/public-profile/v1/stores/:storeNumber
```

## Authentication

Required: Bearer token with `public-profile:read` scope.

```
Authorization: Bearer shk_<your-api-key>
```

## Contract Rules

1. **Additive only**: New fields are optional additions. `contractVersion` stays `public-profile.v1`.
2. **Ignore unknown**: Readers must ignore unknown fields and block types.
3. **Public-safe only**: The feed carries only information safe to show the public.
4. **No caching**: Response has `Cache-Control: no-store`. Poll at most every 15 minutes.

## Image URLs

Images are served from `https://directory.shiekh.store/store-assets/<assetId>`:

- **No sign-in required**: Public endpoints, no API key needed
- **Formats**: PNG, JPEG, WebP only (never SVG, GIF, PDF)
- **Size**: 900 KB or less
- **Headers**: `Content-Type` matches format, `X-Content-Type-Options: nosniff`
- **Immutable**: Each upload gets a new asset ID, old URLs never change
- **Errors**: Unknown/deleted assets return HTTP 404 JSON, never redirects

### Image Fields

| Field | Location | Description |
|-------|----------|-------------|
| `brand.logoUrl` | Envelope | Company logo. Omitted = use falcon default. |
| `defaultStoreImageUrl` | Envelope | Default store image. |
| `photoUrl` | Per store | Store-specific photo. Omitted = use `defaultStoreImageUrl`. |

## Example Response

```json
{
  "contractVersion": "public-profile.v1",
  "generatedAt": "2026-12-10T12:00:00.000Z",
  "companyTiles": [
    { "key": "instagram", "label": "Instagram", "url": "https://www.instagram.com/shiekh", "order": 5 }
  ],
  "brand": {
    "logoUrl": "https://directory.shiekh.store/store-assets/abc123def456789012345678901234"
  },
  "findStoreUrl": "https://www.shiekh.com/stores",
  "defaultStoreImageUrl": "https://directory.shiekh.store/store-assets/def456abc789012345678901234567",
  "stores": [
    {
      "storeNumber": "42",
      "status": "Active",
      "pageEnabled": true,
      "name": "Shiekh Los Angeles",
      "address": {
        "street": "123 Main St",
        "city": "Los Angeles",
        "state": "CA",
        "zip": "90001"
      },
      "timeZone": "America/Los_Angeles",
      "phone": "+12135550001",
      "reviewUrl": "https://g.page/r/abc/review",
      "photoUrl": "https://directory.shiekh.store/store-assets/789abc012345678901234567890123"
    }
  ]
}
```

## Error Codes

| Code | HTTP Status | Description |
|------|-------------|-------------|
| `invalid_token` | 401 | Missing or invalid API key |
| `insufficient_scope` | 403 | Key doesn't have `public-profile:read` scope |
| `invalid_store_number` | 400 | Store number must be digits only |
| `store_not_found` | 404 | Store doesn't exist or is planned/warehouse |
| `rate_limit_exceeded` | 429 | Too many requests (back off and retry) |
| `internal_error` | 500 | Server error (retry with backoff) |

## Best Practices

1. **Handle missing fields**: All new fields are optional. Check existence before use.
2. **Fallback images**: When `photoUrl` is missing, use `defaultStoreImageUrl`. When both are missing, use a local placeholder.
3. **Cache images**: Image URLs are immutable. Cache aggressively.
4. **Retry on errors**: 429 and 5xx errors should be retried with exponential backoff.
5. **Refresh interval**: Poll every 15 minutes. Changes show within this window.
