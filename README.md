# Northstar | Agentic Portfolio Monitoring

A local, two-sided application built from `agentic_portfolio_demo_workflow.md`, which follows the *Multi-Agent Assistant for Event-Driven Portfolio Monitoring* project. It shows a portfolio manager moving from portfolio monitoring to an evidence-backed, human-reviewed advisory.

Course project for **MGT 8803 AI for Finance** (Georgia Tech).

## Quick start

```bash
git clone https://github.com/<your-username>/agentic_portfolio_live_demo.git
cd agentic_portfolio_live_demo
python3 server.py
```

Or, from a downloaded copy of this folder:

- **macOS:** double-click `START_DEMO.command`, or run `python3 server.py` in this folder.
- **Windows:** double-click `START_DEMO.bat`, or run `python server.py` in this folder.
- **Linux:** run `python3 server.py`.

The browser opens the **demo stage** at http://localhost:8765/demo.html. It shows two panes side by side: the analyst / PM dashboard (frontend) and the agents at work (backend). Pick one of three urgent-review triggers, then step with **Next step** or **Auto-run** (keys N and A). The analyst pane stays on the dashboard: the alert card fills in progress and findings, and the one-page report opens when the advisory is ready. The analyst can also steer the case through the Orchestrator: ask follow-up questions, reject a hypothesis or direct research to company, sector or macro sources.

You can also open each view on its own:
- **Analyst views** (audience): http://localhost:8765. This gives the Portfolio dashboard, Investigation page and one-page report.
- **Agent Control Room** (presenter): http://localhost:8765/?view=control.

Requirements: Python 3.9+ and a modern browser. No pip installs, API keys or internet access are needed. Press Ctrl+C to stop the server. See `agentic_portfolio_demo_workflow.md` for the full demo workflow specification.

## What it covers (workflow stages)

| Stage | Where |
|---|---|
| 1. Monitor portfolio | Dashboard: NAV, cash, invested capital, total/realized/unrealized P&L, returns vs benchmark (since inception, YTD, since last review), allocation donut, profit history with rebalancings, sector weights vs targets and limits, risk and concentration, transactions, trading costs, review items, holdings table, holding detail drawer |
| 2. Data connections | Control Room: source directory with feed mode and last-refresh time |
| 3. Detect event | Deterministic trigger engine with three rules: price move of ±5% or ±5 pp vs benchmark; position or sector over its limit; unrealized P&L down ≥30% vs prior close. Dashboard alert card |
| 4–6. Plan, research, analyze, replan | Orchestrator with Research, Analysis and Portfolio workers; evidence gate; bounded replanning (3 research passes max) |
| 7. Hold vs rebalance | Hold, rebalance-to-target and trim-to-limit scenarios with costs; suggestion of Hold, Monitor or Review for rebalancing |
| 8. One-page report | Six-section advisory with citations. Reviewer can acknowledge, request more investigation or mark an action for approval. Print/PDF and audit JSON export. No trade execution |

## Project structure

```
agentic_portfolio_live_demo/
├── server.py                            # Backend: HTTP server, trigger rules, agent state machine (standard library only)
├── index.html, app.js                   # Analyst dashboard, investigation page, report, Agent Control Room
├── demo.html, demo.js                   # Side-by-side demo stage (analyst pane + agents pane)
├── styles.css                           # Shared styles
├── START_DEMO.command / START_DEMO.bat  # One-click launchers (macOS / Windows)
└── agentic_portfolio_demo_workflow.md   # Demo workflow specification
```

Options: `python3 server.py --port 9000` to change the port, `--no-browser` to skip opening the browser.

## Scope and data disclosure

- **What's real:** the frontend, the backend state machine, the trigger rules and the portfolio calculations.
- **What isn't:** market data, filings and news are a **deterministic local replay**. Companies are fictional. Agent reasoning follows fixed rules; there are **no LLM, market-data, filing or brokerage API calls**. Timestamps run on a replay clock starting Nov 6, 2026 14:35 UTC.
- **Where it's disclosed:** the analyst-facing views are intentionally styled as the target product. Provenance is disclosed in the Control Room (Data connections feed mode, evidence-ledger provenance tags), in the exported audit JSON (`provenance: "replay"` on each evidence item), and here.

All figures are illustrative and are not investment advice.
