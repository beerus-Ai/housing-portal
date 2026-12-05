# Implementation proposal (slide text)

Text of [`implementation-proposal.pptx`](implementation-proposal.pptx): five slides (title plus four content slides) answering the faculty brief for winning groups. All figures are estimates for an assumed 200-flat, 3-wing society, in INR, excluding 18% GST. They are not facts about any real society and would be confirmed in discovery.

## 1. Sahyadri Heights Housing Society Portal: implementation proposal
How we would roll it out, what it costs over three years, and who supports it.
BPA Using AI | MBA group presentation | December 2026.

## 2. Twelve weeks from discovery to hypercare
Seven steps; one wing pilots first, all wings go live in week 8.

| # | Step | What happens | Weeks |
| --- | --- | --- | --- |
| 1 | Discovery | Committee workshops, current process, KPIs, DPDP terms | W1-W2 |
| 2 | Configure | Roles and positions, modules, approval limit, access | W2-W4 |
| 3 | Migrate data | Bulk CSV: residents, accounts, vendors, stock (dry run first) | W3-W4 |
| 4 | Set up channels | Hosting, domain, email desk, Telegram, NFC cards | W4-W5 |
| 5 | Pilot one wing | About 65 flats plus the gate desk; weekly fixes | W5-W7 |
| 6 | Train | Committee, guards, staff, residents | W6-W8 |
| 7 | Go-live and hypercare | All wings in week 8; 4 weeks of daily checks | W8-W12 |

Milestones: end W7 pilot go/no-go | start W8 go-live for all wings | end W12 hypercare exit, hand over to support.

Assumptions: 200 flats in 3 wings; committee available 2 hours a week; the resident list exists in a spreadsheet. Data import uses the portal's own bulk upload (dry run first), so every row is audited.

## 3. Low setup fee, tiered per-flat subscription
Charged the way Indian society apps charge: per flat per month, billed annually in advance.

| Part | Price | Includes |
| --- | --- | --- |
| One-time setup | ₹25,000 per society | Onboarding, data migration via bulk CSV, training; waived with a 2-year annual commitment |
| Basic | Free, with local sponsor ads | Gate and visitors, notices, requests and tracking |
| Standard (worked example) | ₹40 per flat per month | Everything in Basic, plus dues, wallet, amenities, staff and vendor management |
| Premium | ₹75 per flat per month | Everything in Standard, plus WhatsApp and Telegram intake, AI triage, NFC gate cards |

Terms: billed annually in advance; WhatsApp messages and NFC hardware at cost; GST 18% extra. Basic is funded by up to 4 local sponsor slots at about ₹1,500 a month (about ₹72,000 a year per society): first-party ads, no tracking, no resident data shared, and the committee can hide any ad. Standard and Premium are ad-free.
Market: ₹9–50 per flat/month (MyGate, NoBrokerHood, ADDA, ApnaComplex); we price above it for WhatsApp, AI triage and NFC in one product.

Worked example, 200 flats on Standard (₹40 per flat per month): ₹8,000 subscription per month; ₹96,000 per year; ₹3.13 L over 3 years including the ₹25,000 setup (₹2.88 L if waived); ₹43.5 per flat per month including setup (₹40 if waived).

Sources: MyGate, NoBrokerHood, ADDA, ApnaComplex, GateKeeperZero via public listings and third-party reviews, Dec 2026. Most vendors do not publish list prices, so market figures are ranges.

## 4. First client pays back early in Year 2; scale adds margin
Our cost for a 200-flat society on Premium scope, against our revenue (estimates, INR).

| Cost item | Basis (assumption) | Year 1 | Year 2 | Year 3 | 3-yr total |
| --- | --- | ---: | ---: | ---: | ---: |
| Implementation (one-time) | ~75 person-days at ₹2,000 | 1,50,000 | – | – | 1,50,000 |
| Hosting: app + managed Postgres | Paid Render plan, backups | 18,000 | 18,000 | 18,000 | 54,000 |
| Domain and TLS | .in domain, free certificate | 1,000 | 1,000 | 1,000 | 3,000 |
| Email desk (n8n) | Self-hosted n8n, Gmail | 12,000 | 12,000 | 12,000 | 36,000 |
| WhatsApp messages | ~3,000/month at ~₹0.15 | 6,000 | 6,000 | 6,000 | 18,000 |
| NFC cards and readers | 300 cards, 2 readers, spares | 21,000 | 3,000 | 3,000 | 27,000 |
| AI API usage | ~600 calls/month, small model | 4,000 | 4,000 | 4,000 | 12,000 |
| Support staff | 0.1 FTE at ₹30,000/month | 36,000 | 36,000 | 36,000 | 1,08,000 |
| **Total cost** | | **2,48,000** | **80,000** | **80,000** | **4,08,000** |
| **Cost per flat per month** | ÷ 200 flats ÷ 12 | **₹103** | **₹33** | **₹33** | **₹57** |
| **Revenue (Premium)** | Setup + ₹75 + pass-through | **2,32,000** | **1,89,000** | **1,89,000** | **6,10,000** |
| **Net to us** | Revenue minus cost | **−16,000** | **+1,09,000** | **+1,09,000** | **+2,02,000** |

Callouts: ₹57, our cost per flat per month over 3 years (₹33 from Year 2); +₹2.02 L over 3 years for the first society (Year 1 is −₹16,000, paid back in month 14); +₹1.45 L in Year 1 per new society once about 10 share hosting and support.

Why: the ₹25,000 setup fee covers a sixth of our first rollout (₹1.5 L of effort); ₹75 per flat (₹1.8 L a year) recovers the rest within 14 months.
Assumptions: revenue = ₹25,000 setup + ₹1,80,000/yr subscription (₹75 × 200 flats × 12) + WhatsApp and NFC at cost; US$1 = ₹88; Telegram free; AI sends redacted text only. At scale: 10 societies share hosting (₹60,000/yr), n8n and 0.5 FTE support; a repeat rollout takes about 15 person-days. Per new society at that scale, Year 1 cost is about ₹87,500 (₹30,000 rollout, ₹26,500 shared run cost, ₹31,000 WhatsApp, NFC and AI) against ₹2,32,000 revenue.

## 5. Who delivers it, and our exit if not chosen
Six-person team from our [contribution matrix](../contribution-matrix.md), about 1.3 FTE for 12 weeks, then 0.1 FTE support.

| Role | Matrix role | FTE | Responsibilities |
| --- | --- | ---: | --- |
| Engagement lead | Design lead | 0.25 | Scope, committee contact, weekly status, go/no-go |
| Process and training lead | Design lead | 0.20 | Process maps, roles and modules, guides, training |
| Technical lead | Development lead | 0.30 | Hosting, security, Telegram, email desk, NFC |
| Migration developer | Development lead | 0.20 | Bulk CSV dry runs and imports, fixes |
| Test lead | Testing lead | 0.20 | UAT scripts, pilot defects, sign-off |
| Support lead | Testing lead | 0.15 | Help desk in pilot and hypercare, then support |

Society side (no fee): committee head as sponsor and approver, a sysadmin committee member for first-line admin, the guard supervisor, and one resident champion per wing.

If another team is chosen:
1. **Handover, free:** code, tests, CI, docs, process flows and deploy guide.
2. **Knowledge transfer, free:** two 2-hour sessions and 30 days of email Q&A.
3. **Advisory, paid, optional:** ₹2,000 per hour, on request, capped.
4. **Not offered:** warranty on code others change; we keep no resident data.
