# Integrations

**No external system is connected in this build.** Nothing in this repository calls a bank, a booking
channel, a messaging provider, a payment gateway or an AI provider. Where an integration is planned, the
data model and internal interface exist, and this document lists exactly what is required before a real
connection can be made. Every connection requires the owner's explicit approval, authorised access granted by
the provider, and credentials held in a secret store (never in the database, code or logs).

The system will never ask for, store or use online-banking usernames or passwords, and will never scrape a
bank or a platform.

## Banks (QNB, QIB, CBQ, Doha Bank, others)

| Today | CSV statement import (owner downloads statements from online banking and uploads them). Matching, suspense and reconciliation work on imported data. Each `bank_account` has `feed_status`; the reconciliation screen warns when feeds are not connected |
|---|---|
| Interface | `bank_account.feed_kind` (manual / file / open_banking / bank_api), `feed_status`, `feed_last_sync`, `bank_import_batch` (source, file hash, row counts), `bank_transaction` (de-duplicated by row hash). A feed adapter only needs to produce the same normalised rows as `parseStatementCsv` |
| Options to obtain automated feeds | (1) The bank's corporate/host-to-host channel (e.g. SFTP delivery of MT940/CAMT.053 statements), (2) a bank API programme where offered, (3) an authorised aggregator licensed in Qatar, if and when available under Qatar Central Bank rules |
| Required from the owner | A request to each bank's corporate banking relationship manager; the bank's technical specification and onboarding documents; a signed agreement; certificates or keys issued by the bank; confirmation of read-only (statement) scope |
| Required technically | Secret store for certificates, an SFTP or HTTPS client job in the worker tier, parser for the bank's format (MT940 / CAMT.053 / bank CSV), reconciliation of the feed's opening and closing balances on every file |
| Never | Payment initiation or transfers. The platform has no endpoint that moves money |

## Short-stay channels (Airbnb, Booking.com, others)

| Today | `booking` table with overlap prevention, `channel_connection` with `credential_ref` only, listing data in both languages |
|---|---|
| Path | Direct API access is restricted by these platforms to approved partners. The practical route is a certified channel manager that already has partner access (the owner contracts with it), or applying for partner status |
| Required | Commercial agreement with the channel manager or platform; API credentials issued to the owner's account; property/host IDs mapped to units; agreed source of truth for rates and availability |
| Technical | Webhook endpoint with signature verification, idempotent booking import, availability push from `booking`, rate push from listings, a reconciliation report of channel payouts vs bank credits |

## Rental portals and SEO

| Today | Own public site with structured data (schema.org `Accommodation`), canonical URLs, `hreflang` EN/AR, sitemap, robots, Qatar-specific titles and districts |
|---|---|
| Portals (e.g. Property Finder, Bayut, Qatar Living) | Listing feeds require an agent/agency account with the portal and its feed specification (usually XML). Not built. Publishing to any portal will require the owner's approval per listing |
| Search engines | Google Search Console and Bing Webmaster verification need the owner's domain and account. No ranking position can be promised |

## Messaging (WhatsApp, SMS, email)

| Today | `conversation` and `message` tables; `message.sender_kind` distinguishes `ai_agent`, `employee`, `contact` (tenant or prospect) and `system` so AI-written messages are never presented as human |
|---|---|
| WhatsApp | WhatsApp Business Platform via Meta or an approved provider: verified business, phone number, approved message templates, opt-in records for every tenant. Costs are per conversation and must be approved by the owner |
| SMS / email | A provider account (e.g. a Qatar-licensed SMS gateway; an email service with SPF/DKIM/DMARC on the owner's domain) |
| Rule | No message is sent automatically until the owner enables the channel and the template |

## AI provider

| Today | Schema for agents, runs, approvals, advisory opinions (with mandatory data sources, assumptions, risks, confidence) and market comparables. `ANTHROPIC_API_KEY` is read but nothing calls the API |
|---|---|
| Required | Owner's approval to send portfolio data to the provider, a data-processing agreement, an API key in the secret store, a monthly spend limit |
| Design | Every agent call is recorded in `agent_run` (inputs, outputs, cost); actions in `requires_approval_for` create an `approval_request` and wait for a human; agents have no permission that moves money, signs contracts or changes ownership |

## Market data

No market price data source is included. The advisor must state "reliable market data unavailable" until a
licensed source is connected (e.g. official transaction statistics published by the Ministry of Municipality,
or a commercial data provider under contract). `market_comparable` records keep the source, observation date and URL of
each data point so every figure can be traced.

## Payments (cards, online rent payment)

Not built. Requires a payment service provider licensed for Qatar, a merchant agreement, PCI-DSS scope
reduction via hosted payment pages, and webhook-based reconciliation into `payment_receipt` (still matched to
the bank settlement before it counts as banked).
