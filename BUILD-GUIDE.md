# Build guide: Payment Fraud Investigation Workbench

How this pack is put together, how its numbers are defined, and how to adapt it to your own payment data with Cortex Code (CoCo). To install and run it, see the [README](README.md). The synthetic data and its planted stories are described in [data/README.md](data/README.md).

## Outcome and users

Fraud teams need to score card and real-time payments, see why a payment was flagged, follow the links between accounts, devices, and IPs, and close cases with a clear record, all on the payments data they already keep in Snowflake.

| User | Screen | Decision they make in the app |
|---|---|---|
| Fraud analyst | Alert queue, Case detail | Confirm fraud, mark a false positive, or escalate, with a case note |
| Fraud operations lead | Fraud overview | Where fraud rate and losses are moving, and whether alert precision is acceptable |
| Fraud strategy or model owner | Model & rules | Which score threshold balances caught fraud against alert volume |
| Anyone on the team | Ask | Quick answers about alerts, merchants, and rules without writing SQL |

## Architecture

```mermaid
flowchart LR
  subgraph sf [Snowflake: PAYMENT_FRAUD_WB]
    gen[setup.sql seeded generator] --> raw[RAW tables: transactions, accounts, devices, chargebacks]
    raw --> fv[FEATURES.TXN_VELOCITY dynamic table]
    fv --> train[ML.TRAIN_MODEL]
    train --> reg[ML.FRAUD_XGB in Model Registry]
    reg --> score[ML.SCORE_TRANSACTIONS and daily task]
    score --> scores[ML.SCORES and ML.PR_CURVE]
    scores --> alerts[APP.ALERTS with rules and reason codes]
    raw --> links[APP.LINK_EDGES and LINK_CLUSTERS]
    raw --> kpis[APP.DAILY_KPIS and FRAUD_HEX]
    alerts --> enr[APP.ALERTS_ENRICHED]
    links --> enr
    enr --> sv[APP.ALERTS_SV semantic view]
    sv --> agent[APP.FRAUD_AGENT]
  end
  subgraph appLayer [App]
    client[lib/client.ts] --> mock[Sample: lib/mock/sample.json]
    client --> live[Live: app/api routes via lib/live-data.ts]
  end
  live --> kpis
  live --> enr
  live --> scores
  live --> reg
  live --> agent
```

| Snowflake capability | Where it's used |
|---|---|
| Snowflake SQL, seeded generator | `sql/setup.sql` builds about 3M synthetic payments in place, with no file load |
| Feature Store and dynamic table | Entity `TXN` and feature view `TXN_VELOCITY$1`: 14 card, account, device, merchant, and geo velocity features |
| Snowpark ML and Model Registry | `ML.TRAIN_MODEL` trains XGBoost; `ML.FRAUD_XGB` version `V1` scores in the warehouse; the alert drawer re-scores one row with `predict_proba` |
| Stored procedures and task | `ML.SCORE_TRANSACTIONS` and `ML.SCORE_TRANSACTIONS_TASK` (created suspended) |
| Geospatial: H3 and `ST_DISTANCE` | `APP.FRAUD_HEX` aggregates fraud to resolution-3 cells; distance and speed between swipes feed the impossible-travel rule |
| Recursive CTE | `APP.LINK_CLUSTERS` walks shared devices and IPs between accounts |
| `AI_COMPLETE` | Drafts the case note on Case detail |
| Semantic view, Cortex Analyst, Cortex Agent | `APP.ALERTS_SV` and `APP.FRAUD_AGENT` answer questions on the Ask screen |

**Model method.** The model trains on October payments and is tested on November 1 to 14. Training keeps every fraud and a 12% hash sample of legitimate payments, then weights legitimate rows by 100/12 to undo the down-sampling. Labels are chargebacks plus issuer-confirmed card-testing authorizations. `ML.PR_CURVE` records alerts, true positives, precision, and recall at each threshold on the labeled November data.

**Alerts combine the model and rules.** A payment becomes an alert when its score is 0.5 or higher or a rule fires: card testing (`MERCH_SMALL_1H >= 25 AND AMOUNT < 3`), impossible travel (`KM_FROM_PREV > 500 AND KMH_FROM_PREV > 900`), or shared device (`DEVICE_ACCOUNTS >= 5`). Reason codes come from the same feature values, so the analyst sees why. Priority is High at score 0.9 or any rule (4-hour SLA), Medium at 0.7 (12 hours), otherwise Low (24 hours).

**Link analysis is bounded.** Edges join accounts to devices and IPs. Devices or IPs used by more than 50 accounts are skipped, and the walk stops at depth 4, so a shared public IP doesn't merge the whole bank into one cluster.

**Least privilege.** Setup grants `PAYMENT_FRAUD_WB_ROLE` schema-scoped privileges, and the app connects with only that role and secondary roles off. Every input is passed as a bind variable. Analyst decisions write to `APP.ALERT_ACTIONS` and update `APP.ALERTS`.

## KPIs

| KPI | Definition | Formula | Source | Screen | On the synthetic data |
|---|---|---|---|---|---|
| Fraud rate (bps) | Fraudulent payments per 10,000 payments, November to date | `ROUND(SUM(FRAUD_TXNS) / SUM(TXNS) * 10000, 2)` | `APP.DAILY_KPIS` | Fraud overview | — |
| Fraud loss | Amount of fraudulent payments, November to date | `SUM(FRAUD_LOSS)`, where `FRAUD_LOSS = SUM(chargebacks.AMOUNT)` per day | `APP.DAILY_KPIS` | Fraud overview | — |
| Alert precision on worked alerts | Confirmed fraud over all worked alerts | `COUNT_IF(STATUS = 'CONFIRMED_FRAUD') / NULLIF(COUNT_IF(STATUS IN ('CONFIRMED_FRAUD', 'FALSE_POSITIVE')), 0)` | `APP.ALERTS` | Fraud overview | — |
| Open alerts | Alerts not yet decided | `COUNT_IF(STATUS = 'OPEN')` | `APP.ALERTS` | Fraud overview, Alert queue | — |
| Precision and recall at a threshold | Share of alerts that are fraud, and share of fraud alerted | `TRUE_POS / ALERTS`; `TRUE_POS / SUM(label)` at `SCORE >= threshold` | `ML.PR_CURVE` | Model & rules | At 0.5: 69% precision, 85% recall, about 115 alerts a day (Sample mode) |
| Model AUC | Ranking quality on November test data | `roc_auc_score(test.LABEL, p)` | `ML.MODEL_EVAL` | Model & rules | 0.9996 in Sample mode; high only because the synthetic fraud is easy to separate |
| Fraud by H3 cell | Fraudulent payments and loss per resolution-3 cell, November | `COUNT(*)`, `SUM(c.AMOUNT) GROUP BY H3_LATLNG_TO_CELL_STRING(LAT, LON, 3)` | `APP.FRAUD_HEX` | Fraud overview | — |
| Alert count, alerted amount | Alerts and their total amount, for questions | `COUNT(ALERT_ID)`, `SUM(AMOUNT)` | `APP.ALERTS_SV` | Ask | Card testing at one merchant on Nov 12 (story 1) |

Dashes mean the value isn't a planted story; read it in the app. The five stories (card testing, account takeover, mule ring, impossible travel, and a false-positive cluster after a promotion) are detailed in [data/README.md](data/README.md). Model scores can move slightly between setup runs.

## Build it with CoCo

Open the cloned repository in Cortex Code and work through these phases. Each ends with a check.

1. **Understand the pack.** "Walk me through this repo: the objects in `sql/setup.sql`, the features in `TXN_VELOCITY`, how the model is trained and scored, how alerts and reason codes are built, and how the app reads data in Sample and Live mode."
   Done when you can explain why any one alert was raised from its feature row.
2. **Deploy it as-is.** Follow the README's Live mode steps, then: "Check the KPIs in BUILD-GUIDE.md against `APP.DAILY_KPIS`, `APP.ALERTS`, and `ML.PR_CURVE`, and find each planted story in the app."
   Done when all five stories appear in Live mode.
3. **Map your data.** "Using the Map your data table in BUILD-GUIDE.md, create views over my authorization, account event, and chargeback tables with the pack's column names. Don't change any source objects, and list the PII columns."
   Done when `TXN_VELOCITY` builds from your views.
4. **Adapt the model, rules, and KPIs.** "Retrain `FRAUD_XGB` on my labels with a time-based split, tune the rule thresholds, and show precision, recall, and alerts per day at three thresholds."
   Done when the threshold you choose fits your team's daily alert capacity.
5. **Tighten governance.** "Add masking for customer names and IPs, split analyst and model-owner roles, and test what each role can read and update."
   Done when analysts can decide alerts but can't retrain or re-register the model.
6. **Validate.** Run the checks below before anyone relies on it.

## Map your data

| Pack table.column | Meaning | Your source | Notes |
|---|---|---|---|
| `TRANSACTIONS.TXN_ID`, `TS`, `AMOUNT`, `CHANNEL` | One payment: card present, card not present, or P2P | | Feeds every feature; `TS` drives the velocity windows |
| `TRANSACTIONS.ACCOUNT_ID`, `CARD_ID`, `COUNTERPARTY_ACCOUNT_ID` | Payer, card, and P2P payee | | Card and account velocity; first-time payee |
| `TRANSACTIONS.MERCHANT_ID` | Merchant | | Merchant burst and card-testing rule |
| `TRANSACTIONS.DEVICE_ID`, `IP_ID` | Device and IP used | | New device, shared device, link graph |
| `TRANSACTIONS.LAT`, `LON` | Payment location | | Impossible travel and the H3 map |
| `ACCOUNT_EVENTS.EVENT_TYPE`, `TS`, `DEVICE_ID`, `IP_ID` | Logins, password resets, payees added | | Recent password reset; link graph |
| `CHARGEBACKS.TXN_ID`, `AMOUNT`, `REASON` | Fraud labels | | Training labels and fraud loss; real labels arrive late |
| `MERCHANTS.MERCHANT_NAME`, `CATEGORY`, `MCC` | Merchant attributes | | Shown in the queue and used by the agent |

## Validate

- **Reconcile.** Compare fraud rate in basis points and fraud loss for one month with your fraud team's official report. Investigate any difference over a few percent before going further.
- **Backtest honestly.** Train on an earlier period, test on a later one, and allow for chargeback lag; expect precision and AUC well below the synthetic results.
- **Check the guardrails.** As each role, try to read masked columns, update an alert outside your queue, and retrain the model. Each should fail or come back masked.
- **Review the limitations.** Read the README's Known limitations, especially batch scoring and complete labels, and decide which ones matter for your rollout.
