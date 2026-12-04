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

## 3. Setup fee plus a per-flat subscription
Price scales with society size and fits the monthly maintenance bill; add-ons only if wanted.

| Part | Price | Includes |
| --- | --- | --- |
| One-time setup | ₹1,50,000 per society | Discovery, configuration, CSV data migration; one-wing pilot and training; 4 weeks of hypercare; 50% at kick-off, 50% at go-live |
| Core subscription | ₹30 per flat per month | Requests, notices, dashboards, audit; society modules and resident services; hosting, backups, updates, support; 12-month term, billed yearly |
| Add-ons (each) | +₹5 per flat per month | Messaging intake: Telegram, WhatsApp (messages at cost); AI module: triage, notice drafts, digest; NFC gate cards (cards and readers at cost) |

Worked example, 200 flats with all three add-ons (₹45 per flat per month): ₹9,000 subscription per month; ₹1.08 L per year; ₹5.19 L paid by the society over 3 years including setup, NFC hardware and WhatsApp messages at cost; about ₹72 per flat per month on a 3-year average.

## 4. Three-year cost: about ₹57 per flat a month
Total cost of ownership by component, whoever pays it (estimates, INR, 200 flats).

| Cost item | Basis (assumption) | Year 1 | Year 2 | Year 3 | 3-year |
| --- | --- | ---: | ---: | ---: | ---: |
| Implementation (one-time) | ~75 person-days at ₹2,000 | 1,50,000 | – | – | 1,50,000 |
| Hosting: app + managed Postgres | Paid Render plan, backups | 18,000 | 18,000 | 18,000 | 54,000 |
| Domain and TLS | .in domain, free certificate | 1,000 | 1,000 | 1,000 | 3,000 |
| Email desk (n8n) | Self-hosted n8n, Gmail | 12,000 | 12,000 | 12,000 | 36,000 |
| WhatsApp messages | ~3,000/month at ~₹0.15 | 6,000 | 6,000 | 6,000 | 18,000 |
| NFC cards and readers | 300 cards, 2 readers, spares | 21,000 | 3,000 | 3,000 | 27,000 |
| AI API usage | ~600 calls/month, small model | 4,000 | 4,000 | 4,000 | 12,000 |
| Support staff | 0.1 FTE at ₹30,000/month | 36,000 | 36,000 | 36,000 | 1,08,000 |
| **Total** | | **2,48,000** | **80,000** | **80,000** | **4,08,000** |
| **Per flat per month** | ÷ 200 flats ÷ 12 | **₹103** | **₹33** | **₹33** | **₹57** |

Callouts: ₹103 per flat per month in Year 1 (setup-heavy); ₹33 to run from Year 2; ₹57 over 3 years.

Assumptions: 200 flats; US$1 = ₹88; Telegram intake is free; NFC readers about ₹4,500 each and 10% of cards replaced a year; AI calls send redacted text only; support is shared across clients. Our price (₹5.19 L over 3 years, slide 3) exceeds this ₹4.08 L cost; the gap funds updates, risk and margin.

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
