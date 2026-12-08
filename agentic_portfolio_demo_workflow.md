# Agentic Portfolio Monitoring — Interactive Demo Workflow

## 1. Objective

Demonstrate how a portfolio manager or analyst moves from **portfolio monitoring** to an **evidence-backed investment review** when a material event affects their holdings. The demo must make both the **business experience (frontend)** and the **agentic process (backend/control room)** visible.

The goal is not to automate trading or predict prices. It is to show how coordinated agents can reduce manual research and reporting, evaluate evidence quality, and prepare a portfolio-specific advisory for human review.

> **Demo implementation note:** The workflow below describes the **target experience**. Live connections to external data sources and LLM-powered agent reasoning should be demonstrated as real only when they are implemented. Otherwise, use clearly labeled simulated or replayed feeds, evidence, and agent responses. A historical replay must not use information published after its simulated analysis time.

## 2. End-to-End Business Workflow

### Stage 1 — Monitor portfolio (frontend)

The portfolio manager opens an **Analyst Dashboard** showing a consolidated, continuously updated view of their holdings and decision-relevant metrics.

**Portfolio overview**
- Total market value / net asset value (NAV), cash balance, and invested capital.
- Total portfolio P&L, realized P&L, and unrealized P&L.
- Portfolio return over selected periods (e.g., since inception, year-to-date, and since last review), with external cash flows handled appropriately.
- Benchmark return and benchmark-relative performance.
- Asset, sector, and individual-position allocations versus targets and policy limits.
- Concentration, risk exposures, and any current limit breaches.
- Recent portfolio transactions, relevant trading costs, and outstanding review items.

**Holdings table**
- Ticker/company, quantity, latest price, market value, position weight, target weight, cost basis, unrealized P&L, return, and alert status.
- Selecting a holding reveals its price movements, related announcements, relevant portfolio constraints, and recent investigation history.

**User experience:** The manager sees the current state of the portfolio first, rather than starting from an agent diagram. Important changes appear as alerts without obscuring the rest of the portfolio.

### Stage 2 — Maintain data connections (backend)

The system ingests or retrieves information from **external financial sources** and the organization's **portfolio and policy data** (or simulated local equivalents). The source directory is defined in Section 5 below.

- Market-price updates support valuation, benchmark comparisons, and trigger detection.
- News, filings, company releases, and macroeconomic announcements support investigation.
- Internal holdings, cost-basis, transaction, target-weight, and policy-limit records support portfolio-specific analysis.
- Every fetched evidence item records its **source, publication time, and retrieval time**.
- The frontend indicates the latest refresh timestamp and whether each feed is **live, cached, historical replay, or simulated**.

**User experience:** Portfolio metrics and alert states update as underlying data change. In a self-contained demo, the presenter can inject a simulated event to reproduce this behavior reliably.

### Stage 3 — Detect a material event and create an investigation

A **deterministic trigger engine (not an LLM agent)** continuously checks configurable conditions. For example:

- A stock crosses an absolute or benchmark-relative price-move threshold.
- A position exceeds a portfolio weight or risk limit.
- A selected portfolio profit metric drops by **30% relative to its comparison baseline**.

**Illustrative profit-drop trigger:** If the selected P&L metric declines from **+$10,000 to +$7,000** over the monitoring window, its decline is 30%, or $3,000. This does **not** mean the portfolio's market value fell by 30%. The dashboard should explicitly name the metric and comparison period to avoid ambiguity.

Once a condition fires, the system creates an **event ID** and an investigation record with the affected holdings, price/benchmark context, current portfolio snapshot, trigger explanation, and as-of timestamp.

**Frontend:** An alert card appears with the event, portfolio impact, severity, and **Investigate** action. The presenter opens it to follow the case.

**Backend:** The trigger is recorded and the Orchestrator receives a structured event payload.

### Stage 4 — Orchestrator plans and delegates

**Agent 1: Orchestrator** determines which holdings and risks need attention, creates a task plan, and dispatches requests to specialized workers.

Initial independent tasks may run in parallel:
- **Research Worker:** Find plausible company, sector, and macro developments that might explain the event.
- **Portfolio Worker (initial pass):** Quantify the affected exposure, portfolio P&L change, and any policy breaches.

The **Analysis Worker** then evaluates the explanations using the research ledger and the market/peer context. The final Portfolio Worker assessment follows the analysis when appropriate.

**Backend control room:** Show the Orchestrator's plan, task IDs, assigned agents, inputs, outputs, status, and elapsed steps. Workers exchange results **through the Orchestrator**, not directly with one another.

### Stage 5 — Research and analysis

**Agent 2: Research Worker** gathers relevant evidence from news, company investor-relations announcements, SEC filings, Federal Reserve releases, and other authorized sources. It returns:
- A short event summary.
- An evidence ledger with **source URL, publication timestamp, claim, and relevance**.
- Company-specific, sector-wide, and macroeconomic developments.
- Contradictions, missing information, and available market expectations.

**Agent 3: Analysis Worker** receives research findings and market-price/benchmark/peer context. It returns:
- Ranked potential explanations for the event.
- Supporting and contradicting evidence for each hypothesis.
- An assessment of whether the event is company-specific or broadly market-driven.
- Potential implications for affected holdings.
- Confidence, unresolved questions, and a **`needs_more_research`** flag.

The Analysis Worker must distinguish **evidence of an association** from proof of causality. It must be able to return **insufficient evidence** rather than inventing a cause.

### Stage 6 — Evidence-quality gate and adaptive replanning

The **Orchestrator** inspects whether the available evidence supports a useful, properly qualified conclusion.

**If sufficient:**
1. Accept the supported findings and preserve their citations and uncertainty.
2. Request or complete the final portfolio assessment.
3. Generate the portfolio-specific advisory report.

**If insufficient:**
1. Identify the specific gap or contradiction.
2. Issue a narrower follow-up task to the relevant subagent(s), e.g., “No verified company announcement; investigate contemporaneous sector-wide developments.”
3. Collect new results and rerun the relevant analysis.
4. Repeat only within a **bounded loop** (for the demo, maximum three research iterations).

If the loop limit is reached without adequate evidence, the Orchestrator **does not fabricate an explanation**. It proceeds with an explicitly qualified **insufficient-evidence** outcome and any independently valid portfolio-risk findings.

**Interactive demo moment:** The presenter can choose between a company catalyst, a sector catalyst found after replanning, and no supported catalyst. The backend view must visibly show different tasks, evidence-gate decisions, and final report language for these branches.

### Stage 7 — Evaluate hold versus rebalance

**Agent 4: Portfolio Worker** combines current holdings, prices, constraints, and the Analysis Worker's qualified findings. It computes:
- Updated position and sector weights.
- Current portfolio impact of the event.
- Limit breaches and policy constraints.
- A **Hold** baseline.
- One or more **Review for Rebalancing** scenarios, including required changes in exposure and estimated transaction costs.
- Trade-offs and unresolved questions for the portfolio manager.

The worker may recommend **Hold**, **Monitor**, or **Review for Rebalancing**, but must **not** place orders or assume client approval. A portfolio policy breach can be flagged even if the event's cause remains unclear.

### Stage 8 — Produce a one-page, portfolio-contextualized report

The **Orchestrator** combines the worker results into a concise, review-ready **one-page advisory**. It should include:

1. **Event summary:** What happened, when, and which holdings are affected.
2. **Portfolio impact:** Change in P&L over the stated period, contribution by affected holdings, latest weights, and any breached limits.
3. **Evidence-backed explanation:** Leading hypotheses, source citations, timestamps, confidence, and gaps.
4. **Hold versus rebalance:** Baseline, proposed allocation or trade-size *for review*, estimated costs, and material trade-offs.
5. **Suggested next step:** Hold, monitor, or review for rebalancing, with a clear rationale.
6. **Human approval:** Advisory-only status, reviewer controls, and retained event/task/evidence IDs for auditability.

**Frontend:** The case moves from **Investigating** to **Ready for Review** (or **Ready for Review — Evidence Incomplete**). The manager opens the one-page report and can acknowledge it, request more investigation, or mark a proposed action for subsequent human approval. **No trade is executed.**

## 3. Four-Agent Responsibilities and Boundaries

| Component | Core responsibility | Primary inputs | Expected outputs | Boundary |
|---|---|---|---|---|
| **Agent 1 — Orchestrator** | Owns prioritization, planning, delegation, sufficiency checks, replanning, and the final advisory | Trigger, portfolio context, policy, worker results | Task orders, decision log, evidence gate, one-page report | Cannot fabricate evidence, alter holdings, or trade |
| **Agent 2 — Research Worker** | Retrieves and verifies event evidence | Research question, event time, ticker, market context | Timestamped evidence ledger, event summary, contradictions, gaps | No portfolio recommendations |
| **Agent 3 — Analysis Worker** | Tests competing explanations and assesses implications | Research ledger, stock/benchmark/peer returns | Ranked hypotheses, support, confidence, uncertainty, further-research flag | Cannot invent catalysts or place trades |
| **Agent 4 — Portfolio Worker** | Assesses exposure and compares potential responses | Holdings, prices, cost basis, targets, limits, analysis findings, costs | Updated weights, P&L impact, limit flags, Hold vs. rebalance scenarios | Advisory only; no brokerage access |

**Coordination pattern:** Hub-and-spoke. The Orchestrator is responsible for handoffs and decisions; specialized workers return their findings to it.

## 4. Frontend and Backend Screens for the Demo

| View | What the audience sees | Presenter interaction |
|---|---|---|
| **Analyst Dashboard** | Portfolio value, P&L, holdings, weights, benchmark comparison, risk and alerts | Select holdings; inspect metrics; initiate/replay a material event |
| **Event Detail / Investigation** | Affected holdings, P&L impact, investigation progress, current findings | Open the alert; inspect evolving analysis |
| **Agent Control Room** | Task graph/queue, live agent statuses, source ledger, messages, evidence gate, replan history | Step through or play the run; inspect task payloads; change evidence branch |
| **Advisory Report** | One-page contextualized outcome with citations and hold/rebalance options | Review, acknowledge, request follow-up, or export the report |

**UX principle:** A portfolio manager should not need to understand the agent architecture to use the main dashboard. The Control Room is an optional presenter/operations view that explains *how* the case was investigated.

## 5. Data Sources (Midpoint Report, Section 4.4)

The following directory is taken from **Section 4.4 — Data Source Directory** of the midpoint report, with the intended roles clarified for this demo.

| Source | Access described in report | Used for |
|---|---|---|
| **Federal Reserve** — https://www.federalreserve.gov/feeds/feeds.htm | Free RSS feeds | Macro announcements and policy-event evidence for Research |
| **SEC EDGAR** — https://www.sec.gov/search-filings/edgar-application-programming-interfaces | Free public API | Company filings and disclosures for Research |
| **Bureau of Labor Statistics** — https://www.bls.gov/bls/api_features.htm | Free public API; optional | Macro context for Research / Analysis |
| **Yahoo Finance** — https://finance.yahoo.com/ | Free website; unofficial access via `yfinance` | Stock, benchmark, and ETF prices for monitoring, Analysis, and Portfolio calculations |
| **Company investor-relations websites** | Official company websites | Corporate announcements, earnings releases, and primary-source evidence for Research |
| **Historical market expectations** | Public financial news and earnings previews | Context for event surprises when available |
| **Simulated portfolio** | Local CSV/YAML files | Holdings, weights, constraints, and portfolio calculations |

**Additional data needed for the proposed richer dashboard:** Transaction records, remaining cost basis, target weights, risk policies, and review history. In the initial demo these can be held in a simulated internal database or local files; they are **proposed application inputs**, not additional external sources claimed by the midpoint report.

**Freshness controls:** External feeds should carry visible timestamps. A true live implementation can poll or subscribe to updates; a local demonstration may replay timestamped snapshots. Both must avoid treating later-published sources as contemporaneous evidence in historical replays.

## 6. Suggested Interactive Presenter Scenario

**Starting state:** A portfolio manager is viewing the consolidated holdings dashboard. The monitoring engine is active, and the backend lists the available data connections.

1. **Trigger:** The presenter injects a simulated event that reduces the selected portfolio P&L metric by 30% versus its stated comparison baseline. The affected holdings and trigger definition are shown.
2. **Auto-investigation:** The Orchestrator creates an event, dispatches Research and an initial Portfolio exposure task, and records structured handoffs.
3. **First results:** Research finds no verified company-specific catalyst; Portfolio computes the event impact and checks limits.
4. **Evidence gate:** Analysis reports that the initial explanation is inadequately supported. The Orchestrator explicitly logs **needs more research**.
5. **Replan:** Research receives a targeted sector/macro question; the new evidence either improves confidence or leaves the cause unresolved.
6. **Decision support:** Portfolio evaluates **Hold** versus **Review for Rebalancing**, documenting any breach, costs, and why the alternatives differ.
7. **Final output:** The presenter switches back to the Analyst Dashboard to open the one-page advisory, inspect citations and uncertainties, and demonstrate **human review without execution**.

**What this demonstrates:** Parallel specialization, bounded adaptive investigation, source-grounded reasoning, portfolio-specific decision support, and auditable handoffs—not just a fixed linear workflow.

## 7. Demo Acceptance Criteria

- The frontend begins with a useful, coherent portfolio-management view, not an agent flowchart.
- Triggering an event visibly changes the portfolio alert state and creates an investigation.
- The frontend and backend represent **the same event and state** (shared event ID).
- The backend exposes each agent's task, status, result, citations, and handoffs.
- At least one evidence-insufficiency branch causes a **real change in subsequent tasks**.
- Replanning is bounded; unresolved evidence remains explicitly unresolved.
- The report includes actual portfolio-contextual calculations for the simulated holdings, not just a generic market summary.
- The report compares **Hold** with a proposed alternative and flags human approval.
- The system cannot execute trades.
- Any simulated sources, data refreshes, or agent outputs are plainly identified as simulated.

---

*Source context: **A Multi-Agent Assistant for Event-Driven Portfolio Monitoring**, Final Project Midpoint Report (November 6, 2026), especially Sections 1–4 and 6–7. The 30% P&L-change example, comprehensive dashboard, and explicit frontend/backend presentation flow are requested extensions to the report's original price-spike scenario.*
