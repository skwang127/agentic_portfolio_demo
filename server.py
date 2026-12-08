#!/usr/bin/env python3
"""Northstar portfolio monitoring backend (standard library only).

Presenter note: market data, filings and agent reasoning in this build are a
deterministic local replay. No LLM, market-data, filing or brokerage APIs are
called. Provenance is disclosed in the Agent Control Room (data connections and
evidence ledger) and in README.md; the analyst-facing views are kept product-like.
"""
from __future__ import annotations
import argparse
import copy
from datetime import datetime, timedelta, timezone
import json
import math
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import threading
import time
import webbrowser
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent
LOCK = threading.RLock()

# ---------------------------------------------------------------- replay clock
REPLAY_BASE = datetime(2026, 11, 6, 14, 35, 0, tzinfo=timezone.utc)
START = time.time()


def clock():
    return REPLAY_BASE + timedelta(seconds=time.time() - START)


def iso(dt):
    return dt.astimezone(timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z')


def now():
    return iso(clock())


def money(v):
    return ('-' if v < 0 else '') + '${:,.0f}'.format(abs(v))


def smoney(v):
    return ('+' if v >= 0 else '−') + '${:,.0f}'.format(abs(v))


# ---------------------------------------------------------------- portfolio data
# Fictional companies. value = shares * price at prior close.
HOLDINGS = [
    {'ticker': 'NVTK', 'name': 'Novatek Systems',         'sector': 'Technology',             'shares': 750,  'price': 240.00, 'target_weight': 18.0, 'max_weight': 19.0},
    {'ticker': 'QSMC', 'name': 'Quantum Semiconductor',   'sector': 'Technology',             'shares': 1000, 'price': 115.00, 'target_weight': 11.5, 'max_weight': 13.5},
    {'ticker': 'MRDB', 'name': 'Meridian Bancorp',        'sector': 'Financials',             'shares': 2000, 'price': 52.50,  'target_weight': 10.5, 'max_weight': 12.5},
    {'ticker': 'ARBC', 'name': 'Arbor Consumer Brands',   'sector': 'Consumer Staples',       'shares': 1250, 'price': 80.00,  'target_weight': 10.0, 'max_weight': 12.0},
    {'ticker': 'PNRT', 'name': 'Pinnacle Retail Group',   'sector': 'Consumer Discretionary', 'shares': 2500, 'price': 38.00,  'target_weight': 9.5,  'max_weight': 11.0},
    {'ticker': 'TRMT', 'name': 'Terra Materials',         'sector': 'Materials',              'shares': 2000, 'price': 45.00,  'target_weight': 9.0,  'max_weight': 11.0},
    {'ticker': 'CSTE', 'name': 'Coastal Energy Partners', 'sector': 'Energy',                 'shares': 1250, 'price': 68.00,  'target_weight': 8.5,  'max_weight': 10.5},
    {'ticker': 'HLXB', 'name': 'Helix Biotherapeutics',   'sector': 'Healthcare',             'shares': 2500, 'price': 32.00,  'target_weight': 8.0,  'max_weight': 10.0},
    {'ticker': 'ORLG', 'name': 'Orion Logistics',         'sector': 'Industrials',            'shares': 500,  'price': 140.00, 'target_weight': 7.0,  'max_weight': 9.0},
    {'ticker': 'SLWU', 'name': 'Solarwind Utilities',     'sector': 'Utilities',              'shares': 2500, 'price': 22.00,  'target_weight': 5.5,  'max_weight': 7.5},
]
HBY = {h['ticker']: h for h in HOLDINGS}
CASH = 25000.0
CASH_TARGET = 2.5
SECTOR_LIMITS = {'Technology': 32.0}
DEFAULT_SECTOR_LIMIT = 15.0
UNREALIZED_BASE = {'NVTK': 52000, 'QSMC': 30000, 'MRDB': 12400, 'ARBC': 6800, 'PNRT': -4600,
                   'TRMT': 7900, 'CSTE': -9200, 'HLXB': -11300, 'ORLG': 12700, 'SLWU': 2800}
COST_BASIS = {h['ticker']: h['shares'] * h['price'] - UNREALIZED_BASE[h['ticker']] for h in HOLDINGS}
INCEPTION = '2024-01-02'
REBALANCES = [  # (date, realized gain, trading cost, turnover)
    ('2024-04-01', 3200, 380, 316000), ('2024-07-01', 4100, 410, 342000), ('2024-10-01', 2800, 350, 292000),
    ('2025-01-02', 5200, 460, 383000), ('2025-04-01', 3900, 390, 325000), ('2025-07-01', 6100, 470, 392000),
    ('2025-10-01', 4400, 420, 350000), ('2026-01-02', 3700, 400, 333000), ('2026-04-01', 5600, 450, 375000),
    ('2026-07-01', 4800, 440, 367000), ('2026-10-01', 4500, 450, 375000)]
REALIZED = sum(r[1] for r in REBALANCES)
TRADING_COSTS = sum(r[2] for r in REBALANCES)
TURNOVER = sum(r[3] for r in REBALANCES)
BASE_NAV = sum(h['shares'] * h['price'] for h in HOLDINGS) + CASH
BASE_PROFIT = sum(UNREALIZED_BASE.values()) + REALIZED - TRADING_COSTS
CAPITAL = BASE_NAV - BASE_PROFIT
BENCH_NAME = 'Global Equity Benchmark'
BENCH_RET = {'inception': 14.6, 'ytd': 6.9, 'review': 1.2}
ASSUMED_ANNUAL_VOL = 0.155
FX_RATES = {'USD': 1.0, 'SGD': 1.30, 'EUR': 0.92, 'GBP': 0.79, 'JPY': 152.0}
TRANSACTIONS = [
    {'date': '2026-10-01', 'type': 'SELL', 'ticker': 'NVTK', 'shares': 30,  'price': 236.10, 'cost': 8.50},
    {'date': '2026-10-01', 'type': 'SELL', 'ticker': 'QSMC', 'shares': 50,  'price': 112.30, 'cost': 6.74},
    {'date': '2026-10-01', 'type': 'BUY',  'ticker': 'HLXB', 'shares': 300, 'price': 33.80,  'cost': 12.17},
    {'date': '2026-10-01', 'type': 'BUY',  'ticker': 'SLWU', 'shares': 400, 'price': 21.40,  'cost': 10.27},
    {'date': '2026-07-01', 'type': 'SELL', 'ticker': 'ORLG', 'shares': 40,  'price': 131.80, 'cost': 6.33},
    {'date': '2026-07-01', 'type': 'BUY',  'ticker': 'CSTE', 'shares': 150, 'price': 70.20,  'cost': 12.64},
]
ANNOUNCEMENTS = {
    'NVTK': [('2026-10-28', 'Q3 2026 results: revenue +14% y/y, margins stable'), ('2026-09-17', 'Product launch: Novatek Edge platform')],
    'QSMC': [('2026-10-22', 'Q3 2026 results in line; capex guidance unchanged'), ('2026-08-05', 'New fabrication capacity agreement')],
    'MRDB': [('2026-10-17', 'Q3 2026 results; net interest margin 3.1%'), ('2026-09-02', 'Quarterly dividend declared')],
    'ARBC': [('2026-10-24', 'Q3 2026 results; organic growth +3%'), ('2026-07-11', 'Leadership change: new CFO appointed')],
    'PNRT': [('2026-11-03', 'October same-store sales −1.2%'), ('2026-08-27', 'Q2 2026 results below consensus')],
    'TRMT': [('2026-10-30', 'Q3 2026 results; volumes +5%'), ('2026-09-09', 'Mine expansion approved')],
    'CSTE': [('2026-10-29', 'Q3 2026 results; lower realized prices'), ('2026-08-14', 'Pipeline maintenance completed')],
    'HLXB': [('2026-10-20', 'Phase II trial interim update'), ('2026-09-14', 'Regulatory meeting scheduled for Q1 2027')],
    'ORLG': [('2026-10-23', 'Q3 2026 results; freight volumes +2%'), ('2026-06-30', 'Fleet electrification program')],
    'SLWU': [('2026-10-21', 'Rate case filed with state regulator'), ('2026-08-19', 'Q2 2026 results in line')],
}
SEED_HISTORY = [
    {'id': 'EVT-20260914-001', 'date': '2026-09-14', 'tickers': ['HLXB'], 'trigger': 'Price move −7.8% vs benchmark −0.4%',
     'outcome': 'Insufficient evidence · Monitor', 'status': 'Closed · acknowledged'},
    {'id': 'EVT-20260728-001', 'date': '2026-07-28', 'tickers': ['NVTK'], 'trigger': 'Weight above 19.0% limit',
     'outcome': 'Company-specific (earnings) · Review for rebalancing', 'status': 'Closed · trim approved'},
    {'id': 'EVT-20260512-001', 'date': '2026-05-12', 'tickers': ['CSTE', 'TRMT'], 'trigger': 'Price move −6.1% / −5.4%',
     'outcome': 'Sector-wide commodity repricing · Hold', 'status': 'Closed · acknowledged'},
]
CONNECTIONS = [  # name, used for, presenter-visible mode
    ('Market prices (Yahoo Finance / yfinance)', 'Prices, benchmark, peers', 'replay', 3),
    ('SEC EDGAR filings', 'Company filings and disclosures', 'replay', 41),
    ('Company investor-relations sites', 'Earnings releases, announcements', 'replay', 63),
    ('Financial news & earnings previews', 'News, market expectations', 'replay', 27),
    ('Federal Reserve feeds', 'Macro and policy announcements', 'replay', 118),
    ('Bureau of Labor Statistics', 'Macro data releases', 'replay', 305),
    ('Portfolio & policy database', 'Holdings, cost basis, targets, limits, transactions', 'internal', 1),
]

STORE = {'counter': 0, 'run': None, 'prices': {h['ticker']: h['price'] for h in HOLDINGS},
         'bench_move': 0.0, 'history': copy.deepcopy(SEED_HISTORY)}


# ---------------------------------------------------------------- calculations
def profit_history():
    n = 34
    wig = lambda t: 9000 * math.sin(0.9 * t) + 14000 * math.sin(0.35 * t) - 6000 * math.sin(0.17 * t)
    out = []
    for t in range(n + 1):
        y, m = 2024 + t // 12, t % 12 + 1
        v = BASE_PROFIT * t / n + wig(t) - wig(0) * (1 - t / n) - wig(n) * t / n
        out.append({'date': f'{y}-{m:02}-01' if t else INCEPTION, 'profit': round(v, 2)})
    out[-1]['date'] = '2026-11-06'
    return out


HISTORY = profit_history()


def price_history(ticker):
    """30 trading-day closing prices ending at the prior close (deterministic)."""
    h = HBY[ticker]
    seed = sum(ord(c) for c in ticker)
    pts = []
    for i in range(30):
        k = 29 - i
        drift = 1 + 0.0021 * k * math.sin(seed) + 0.018 * math.sin(0.5 * k + seed) + 0.009 * math.sin(1.7 * k + seed / 3)
        pts.append(round(h['price'] / drift if k else h['price'], 2))
    day0 = datetime(2026, 11, 5)
    dates, d = [], day0
    while len(dates) < 30:
        if d.weekday() < 5:
            dates.append(d.strftime('%Y-%m-%d'))
        d -= timedelta(days=1)
    return [{'date': dt, 'close': p} for dt, p in zip(reversed(dates), pts)]


def snapshot(prices=None):
    prices = prices or STORE['prices']
    items = []
    for h in HOLDINGS:
        p = prices[h['ticker']]
        v = h['shares'] * p
        items.append({'ticker': h['ticker'], 'name': h['name'], 'sector': h['sector'], 'shares': h['shares'],
                      'price': round(p, 2), 'prev_close': h['price'], 'day_return': round(100 * (p / h['price'] - 1), 2),
                      'value': round(v, 2), 'cost_basis': COST_BASIS[h['ticker']],
                      'unrealized': round(v - COST_BASIS[h['ticker']], 2),
                      'target_weight': h['target_weight'], 'max_weight': h['max_weight']})
    invested = sum(i['value'] for i in items)
    nav = invested + CASH
    for i in items:
        i['weight'] = round(100 * i['value'] / nav, 4)
        i['unrealized_pct'] = round(100 * i['unrealized'] / i['cost_basis'], 2)
        i['return_pct'] = i['unrealized_pct']
        i['headroom_pp'] = round(i['max_weight'] - i['weight'], 4)
        i['breach'] = i['weight'] > i['max_weight'] + 1e-9
    sectors = {}
    for i in items:
        s = sectors.setdefault(i['sector'], {'sector': i['sector'], 'value': 0, 'target': 0.0, 'tickers': []})
        s['value'] += i['value']
        s['target'] += i['target_weight']
        s['tickers'].append(i['ticker'])
    sector_list = []
    for s in sectors.values():
        s['weight'] = round(100 * s['value'] / nav, 4)
        s['limit'] = SECTOR_LIMITS.get(s['sector'], DEFAULT_SECTOR_LIMIT)
        s['breach'] = s['weight'] > s['limit'] + 1e-9
        s['target'] = round(s['target'], 2)
        sector_list.append(s)
    sector_list.sort(key=lambda s: -s['value'])
    unreal = sum(i['unrealized'] for i in items)
    return {'items': items, 'sectors': sector_list, 'invested': round(invested, 2), 'cash': CASH,
            'cash_weight': round(100 * CASH / nav, 4), 'nav': round(nav, 2), 'unrealized': round(unreal, 2),
            'realized': REALIZED, 'trading_costs': TRADING_COSTS,
            'total_profit': round(unreal + REALIZED - TRADING_COSTS, 2)}


def dashboard():
    snap = snapshot()
    profit = snap['total_profit']
    hist = copy.deepcopy(HISTORY)
    hist[-1]['profit'] = profit
    p_jan = next(p['profit'] for p in HISTORY if p['date'].startswith('2026-01'))
    p_rev = next(p['profit'] for p in HISTORY if p['date'].startswith('2026-10'))
    bm = STORE['bench_move'] / 100
    comp = lambda base: round(100 * ((1 + base / 100) * (1 + bm) - 1), 2)
    returns = {
        'inception': {'label': 'Since inception', 'from': INCEPTION, 'portfolio': round(100 * profit / CAPITAL, 2), 'benchmark': comp(BENCH_RET['inception'])},
        'ytd': {'label': 'Year to date', 'from': '2026-01-02', 'portfolio': round(100 * (profit - p_jan) / (CAPITAL + p_jan), 2), 'benchmark': comp(BENCH_RET['ytd'])},
        'review': {'label': 'Since last review', 'from': '2026-10-01', 'portfolio': round(100 * (profit - p_rev) / (CAPITAL + p_rev), 2), 'benchmark': comp(BENCH_RET['review'])},
    }
    for r in returns.values():
        r['relative'] = round(r['portfolio'] - r['benchmark'], 2)
    marks = [r[0] for r in REBALANCES] + ['2026-11-06']
    by_month = {p['date'][:7]: p['profit'] for p in hist}
    periods = []
    for i, (date, real, cost, turn) in enumerate(REBALANCES):
        a, b = by_month[date[:7]], by_month[marks[i + 1][:7]]
        periods.append({'date': date, 'until': marks[i + 1], 'realized_gain': real, 'trading_cost': cost,
                        'turnover': turn, 'cost_bps': round(10000 * cost / turn, 1),
                        'profit_at_rebalance': a, 'profit_since': round(b - a, 2)})
    tight = min(snap['items'], key=lambda x: x['headroom_pp'])
    var95 = 1.645 * ASSUMED_ANNUAL_VOL / math.sqrt(252) * snap['nav']
    top = max(snap['items'], key=lambda x: x['weight'])
    run = STORE['run']
    affected = set(run['config']['tickers']) if run and run['status'] != 'closed' else set()
    for i in snap['items']:
        if i['ticker'] in affected:
            i['alert'] = 'Watching' if run['config'].get('mode') == 'watch' else {'active': 'Investigating', 'awaiting_review': 'Ready for review', 'reviewed': 'Reviewed'}.get(run['status'], 'Investigating')
        elif i['breach']:
            i['alert'] = 'Limit breach'
        elif i['headroom_pp'] < 1.5:
            i['alert'] = 'Near limit'
        else:
            i['alert'] = None
    review_items = []
    if run and run['status'] in ('active', 'awaiting_review'):
        review_items.append({'kind': 'case', 'text': f'{run["id"]} · {", ".join(run["config"]["tickers"])} — {run["case_status"]}'})
    for i in snap['items']:
        if i['breach']:
            review_items.append({'kind': 'breach', 'text': f'{i["ticker"]} at {i["weight"]:.2f}% exceeds {i["max_weight"]:.1f}% limit'})
        elif i['headroom_pp'] < 1.5:
            review_items.append({'kind': 'watch', 'text': f'{i["ticker"]} within {i["headroom_pp"]:.1f} pp of {i["max_weight"]:.1f}% limit'})
    for s in snap['sectors']:
        if s['breach']:
            review_items.append({'kind': 'breach', 'text': f'{s["sector"]} sector at {s["weight"]:.1f}% exceeds {s["limit"]:.0f}% limit'})
    review_items.append({'kind': 'scheduled', 'text': 'Quarterly policy review and rebalance due Jan 2, 2027'})
    return {
        'as_of': now(), 'base_currency': 'USD', 'fx_rates': FX_RATES, 'benchmark_name': BENCH_NAME,
        'nav': snap['nav'], 'cash': snap['cash'], 'cash_weight': snap['cash_weight'], 'invested': snap['invested'],
        'capital_invested': CAPITAL, 'inception': INCEPTION,
        'pnl': {'total': snap['total_profit'], 'total_pct': round(100 * snap['total_profit'] / CAPITAL, 2),
                'unrealized': snap['unrealized'], 'unrealized_pct': round(100 * snap['unrealized'] / sum(COST_BASIS.values()), 2),
                'realized': REALIZED, 'trading_costs': TRADING_COSTS,
                'day_change': round(snap['unrealized'] - sum(UNREALIZED_BASE.values()), 2)},
        'returns': returns, 'cash_flow_note': 'No external cash flows since inception; time-weighted and money-weighted returns coincide.',
        'costs': {'total': TRADING_COSTS, 'turnover': TURNOVER, 'avg_bps': round(10000 * TRADING_COSTS / TURNOVER, 1),
                  'pct_of_gross': round(100 * TRADING_COSTS / (sum(UNREALIZED_BASE.values()) + REALIZED), 2)},
        'risk': {'var95_1d': round(var95, 2), 'assumed_annual_vol_pct': ASSUMED_ANNUAL_VOL * 100,
                 'largest_position': {'ticker': top['ticker'], 'weight': top['weight']},
                 'top3_weight': round(sum(sorted((i['weight'] for i in snap['items']), reverse=True)[:3]), 2),
                 'min_headroom': {'ticker': tight['ticker'], 'pp': tight['headroom_pp']},
                 'breaches': sum(1 for i in snap['items'] if i['breach']) + sum(1 for s in snap['sectors'] if s['breach'])},
        'holdings': snap['items'], 'sectors': snap['sectors'], 'cash_target': CASH_TARGET,
        'history': hist, 'rebalances': periods,
        'transactions': [dict(t, value=round(t['shares'] * t['price'], 2)) for t in TRANSACTIONS],
        'review_items': review_items,
    }


def holding_detail(ticker):
    h = HBY[ticker]
    prices = price_history(ticker)
    if STORE['prices'][ticker] != h['price']:
        prices.append({'date': '2026-11-06', 'close': round(STORE['prices'][ticker], 2), 'intraday': True})
    ann = [{'date': d, 'headline': t, 'source': 'Company investor relations'} for d, t in ANNOUNCEMENTS[ticker]]
    run = STORE['run']
    if run:
        for e in run['evidence']:
            if e.get('ticker') == ticker and e['admissible']:
                ann.insert(0, {'date': e['published_at'][:10], 'headline': e['headline'], 'source': e['source']})
    hist = [c for c in STORE['history'] if ticker in c['tickers']]
    if run and ticker in run['config']['tickers']:
        hist.insert(0, {'id': run['id'], 'date': run['created_at'][:10], 'tickers': run['config']['tickers'],
                        'trigger': run['trigger_summary'], 'outcome': run['report']['recommendation'] if run['report'] else 'In progress',
                        'status': run['case_status']})
    s = next(x for x in snapshot()['sectors'] if x['sector'] == h['sector'])
    return {'ticker': ticker, 'prices': prices, 'announcements': ann, 'history': hist,
            'constraints': {'target_weight': h['target_weight'], 'max_weight': h['max_weight'],
                            'sector': h['sector'], 'sector_weight': s['weight'], 'sector_limit': s['limit']}}


def connections():
    t = clock()
    return [{'name': n, 'use': u, 'mode': m, 'last_refresh': iso(t - timedelta(seconds=lag)), 'status': 'ok'}
            for n, u, m, lag in CONNECTIONS]


# ---------------------------------------------------------------- case records
def record(run, agent, title, detail, kind='info', task_id=None):
    run['seq'] = run.get('seq', 0) + 1
    run['activity'].append({'id': f'L-{len(run["activity"])+1:03}', 'time': now(), 'agent': agent, 'seq': run['seq'],
                            'title': title, 'detail': detail, 'kind': kind, 'task_id': task_id})


def message(run, sender, recipient, title, payload, task_id=None, typ='request'):
    run['seq'] = run.get('seq', 0) + 1
    run['messages'].append({'id': f'M-{len(run["messages"])+1:03}', 'event_id': run['id'], 'task_id': task_id, 'seq': run['seq'],
                            'from': sender, 'to': recipient, 'type': typ, 'title': title, 'created_at': now(),
                            'execution_permission': 'none', 'payload': payload})


def next_task_id(run, prefix):
    return f'{prefix}-{sum(1 for t in run["tasks"] if t["id"].startswith(prefix)) + 1:03}'


def task(run, agent, objective, required_output, inputs=None):
    tid = next_task_id(run, {'research': 'R', 'analysis': 'A', 'portfolio': 'P'}[agent])
    run['tasks'].append({'id': tid, 'agent': agent, 'objective': objective, 'required_output': required_output,
                         'inputs': inputs or {}, 'status': 'queued', 'result': None, 'created_at': now(), 'completed_at': None})
    message(run, 'orchestrator', agent, f'Dispatch {tid}',
            {'objective': objective, 'inputs': inputs or {}, 'required_output': required_output,
             'evidence_cutoff': run['cutoff'], 'research_pass': run['loops'] + (1 if agent == 'research' else 0)}, tid)
    record(run, 'orchestrator', f'Delegated {tid} → {agent.title()} Worker', objective, 'dispatch', tid)
    return tid


def open_task(run, agent):
    return next(t for t in reversed(run['tasks']) if t['agent'] == agent and t['status'] == 'queued')


def finish(run, t, result, headline):
    t['status'], t['result'], t['completed_at'] = 'completed', result, now()
    message(run, t['agent'], 'orchestrator', headline, result, t['id'], 'response')
    record(run, t['agent'], headline, t['objective'], 'completed', t['id'])


def add_evidence(run, category, source, headline, claim, relevance, minutes_before, ticker=None, admissible=True, reason=None):
    sid = f'E-{len(run["evidence"]) + 101}'
    pub = run['event_dt'] - timedelta(minutes=minutes_before) if minutes_before is not None else None
    run['evidence'].append({'id': sid, 'category': category, 'source': source, 'headline': headline, 'claim': claim,
                            'relevance': relevance, 'ticker': ticker,
                            'published_at': iso(pub) if pub else None, 'retrieved_at': now(),
                            'admissible': admissible, 'exclusion_reason': reason, 'url': None,
                            'provenance': 'replay'})
    return sid


# ---------------------------------------------------------------- trigger engine
PRICE_RULE = 5.0
PNL_RULE = 30.0
CRITICAL_NAV_DROP = 5.0      # one-session NAV loss that makes an event critical
CRITICAL_PNL_DROP = 50.0     # or unrealized P&L down this much
VOL_RULE = 1.5               # 30-day volatility at this multiple of its 1-year average opens a low-priority watch


def evaluate_rules(moves, bench):
    prices = dict(STORE['prices'])
    for t, r in moves.items():
        prices[t] = HBY[t]['price'] * (1 + r / 100)
    before, after = snapshot(), snapshot(prices)
    fired = []
    for t, r in moves.items():
        if abs(r) >= PRICE_RULE or abs(r - bench) >= PRICE_RULE:
            fired.append({'rule': 'price_move', 'ticker': t, 'severity': 'medium',
                          'text': f'{t} {r:+.1f}% vs benchmark {bench:+.1f}% (abnormal {r - bench:+.1f} pp; threshold ±{PRICE_RULE:g}%)'})
    for i in after['items']:
        if i['breach']:
            fired.append({'rule': 'weight_limit', 'ticker': i['ticker'], 'severity': 'high',
                          'text': f'{i["ticker"]} weight {i["weight"]:.2f}% exceeds {i["max_weight"]:.1f}% policy limit'})
    for s in after['sectors']:
        if s['breach']:
            fired.append({'rule': 'sector_limit', 'ticker': None, 'severity': 'high',
                          'text': f'{s["sector"]} sector {s["weight"]:.2f}% exceeds {s["limit"]:.0f}% limit'})
    u0 = sum(UNREALIZED_BASE.values())
    u1 = after['unrealized']
    if u0 > 0 and (u0 - u1) / u0 * 100 >= PNL_RULE:
        fired.append({'rule': 'pnl_drop', 'ticker': None, 'severity': 'high',
                      'metric': 'Unrealized P&L', 'comparison': 'prior close', 'before': u0, 'after': round(u1, 2),
                      'change_pct': round(100 * (u1 - u0) / u0, 2),
                      'text': f'Unrealized P&L fell {money(u0)} → {money(u1)} ({100*(u1-u0)/u0:+.1f}%) vs prior close; threshold −{PNL_RULE:g}%. Portfolio value change: {100*(after["nav"]-before["nav"])/before["nav"]:+.2f}%'})
    return fired, before, after, prices


def trigger(payload):
    if STORE['run'] and STORE['run']['status'] in ('active', 'awaiting_review'):
        raise ValueError('Close or reset the open case before injecting another event.')
    if payload.get('type') == 'volatility':
        return trigger_watch(payload)
    moves_in = payload.get('moves')
    if not isinstance(moves_in, dict) or not moves_in:
        raise ValueError('Provide at least one holding price move.')
    moves = {}
    for t, r in moves_in.items():
        t = str(t).upper()
        if t not in HBY:
            raise ValueError(f'Unknown holding {t}.')
        try:
            r = float(r)
        except (TypeError, ValueError):
            raise ValueError(f'Enter a valid return for {t}.')
        if not math.isfinite(r) or not -90 < r <= 300:
            raise ValueError('Returns must be between −90% and 300%.')
        moves[t] = r
    try:
        bench = float(payload.get('benchmark_return', 0))
        fee = float(payload.get('fee_bps', 10))
    except (TypeError, ValueError):
        raise ValueError('Enter valid benchmark and fee values.')
    if not (-50 < bench < 50 and 0 <= fee <= 500):
        raise ValueError('Benchmark must be within ±50% and fees within 0–500 bps.')
    signal = payload.get('initial_signal', 'sector')
    if signal not in ('sector', 'company', 'unclear'):
        raise ValueError('Invalid evidence branch.')
    fired, before, after, prices = evaluate_rules(moves, bench)
    if not fired:
        raise ValueError('No monitoring rule fired (price ±5% / ±5 pp vs benchmark, weight or sector limit, or −30% unrealized P&L). Prices were not changed.')
    if STORE['run']:
        archive(STORE['run'])
    STORE['prices'], STORE['bench_move'] = prices, bench
    STORE['counter'] += 1
    t0 = clock()
    rid = f'EVT-{t0:%Y%m%d}-{STORE["counter"]:03}'
    tickers = sorted(moves, key=lambda t: -abs(moves[t] * HBY[t]['shares'] * HBY[t]['price']))
    severity = 'high' if any(f['severity'] == 'high' for f in fired) else 'medium'
    nav_drop = 100 * (before['nav'] - after['nav']) / before['nav']
    u_drop = 100 * (before['unrealized'] - after['unrealized']) / before['unrealized'] if before['unrealized'] > 0 else 0
    if nav_drop >= CRITICAL_NAV_DROP or u_drop >= CRITICAL_PNL_DROP:
        severity = 'critical'
        fired.insert(0, {'rule': 'critical_loss', 'ticker': None, 'severity': 'critical',
                         'text': f'Critical loss: portfolio value {-nav_drop:+.2f}% and unrealized P&L {-u_drop:+.1f}% in one session '
                                 f'(critical thresholds −{CRITICAL_NAV_DROP:g}% NAV or −{CRITICAL_PNL_DROP:g}% unrealized P&L)'})
    pnl_change = after['total_profit'] - before['total_profit']
    summary = '; '.join(f['text'] for f in fired)
    run = {'id': rid, 'created_at': iso(t0), 'event_dt': t0, 'cutoff': iso(t0),
           'config': {'moves': moves, 'tickers': tickers, 'primary': tickers[0], 'benchmark_return': bench,
                      'fee_bps': fee, 'initial_signal': signal,
                      'gate_mode': 'manual' if payload.get('gate_mode') == 'manual' else 'auto'},
           'rules': fired, 'severity': severity, 'trigger_summary': fired[0]['text'],
           'impact': {'pnl_change': round(pnl_change, 2), 'nav_before': before['nav'], 'nav_after': after['nav'],
                      'nav_change_pct': round(100 * (after['nav'] - before['nav']) / before['nav'], 3),
                      'unrealized_before': before['unrealized'], 'unrealized_after': after['unrealized']},
           'followup_signal': 'unclear' if signal == 'unclear' else 'sector',
           'phase': 'alerted', 'phase_label': 'Alert raised', 'status': 'active', 'case_status': 'Investigating',
           'loops': 0, 'max_loops': 2, 'activity': [], 'messages': [], 'tasks': [], 'evidence': [],
           'analysis': None, 'initial_analysis': None, 'drift': None, 'scenarios': None, 'report': None,
           'reviews': [], 'human_review': None, 'directives': [], 'rejected': {}, 'report_history': [], 'gate_pending': False, 'version': 1}
    record(run, 'monitor', 'Monitoring rule fired', summary, 'trigger')
    message(run, 'monitor', 'orchestrator', 'Event payload',
            {'event_id': rid, 'rules_fired': fired, 'affected_holdings': tickers, 'moves_pct': moves,
             'benchmark_return_pct': bench, 'portfolio_snapshot': {'nav_before': before['nav'], 'nav_after': after['nav'],
             'unrealized_before': before['unrealized'], 'unrealized_after': after['unrealized']}, 'as_of': iso(t0)}, None, 'event')
    STORE['run'] = run
    return run


def trigger_watch(payload):
    T = str(payload.get('ticker', '')).upper()
    if T not in HBY:
        raise ValueError('Unknown holding.')
    try:
        hist, cur = float(payload.get('vol_hist', 10)), float(payload.get('vol_now', 17.5))
    except (TypeError, ValueError):
        raise ValueError('Enter valid volatility figures.')
    if not (0 < hist < 200 and 0 < cur < 400):
        raise ValueError('Volatility must be a positive percentage.')
    ratio = cur / hist
    if ratio < VOL_RULE:
        raise ValueError(f'No rule fired: volatility is {ratio:.2f}× its average (watch threshold {VOL_RULE:g}×).')
    if STORE['run']:
        archive(STORE['run'])
    STORE['counter'] += 1
    t0 = clock()
    rid = f'WCH-{t0:%Y%m%d}-{STORE["counter"]:03}'
    snap = snapshot()
    fired = [{'rule': 'volatility_watch', 'ticker': T, 'severity': 'low',
              'text': f'{T} 30-day volatility {cur:.1f}% vs 1-year average {hist:.1f}% ({ratio:.2f}×; watch threshold {VOL_RULE:g}×). '
                      'No price or limit rule breached; no portfolio loss yet.'}]
    run = {'id': rid, 'created_at': iso(t0), 'event_dt': t0, 'cutoff': iso(t0),
           'config': {'mode': 'watch', 'moves': {T: 0.0}, 'tickers': [T], 'primary': T, 'benchmark_return': 0.0,
                      'fee_bps': float(payload.get('fee_bps', 10)), 'initial_signal': 'watch', 'vol_hist': hist, 'vol_now': cur,
                      'gate_mode': 'manual' if payload.get('gate_mode') == 'manual' else 'auto'},
           'rules': fired, 'severity': 'low', 'trigger_summary': fired[0]['text'],
           'impact': {'pnl_change': 0.0, 'nav_before': snap['nav'], 'nav_after': snap['nav'], 'nav_change_pct': 0.0,
                      'unrealized_before': snap['unrealized'], 'unrealized_after': snap['unrealized']},
           'followup_signal': 'unclear', 'phase': 'alerted', 'phase_label': 'Low-priority watch opened', 'status': 'active',
           'case_status': 'Watching', 'loops': 0, 'max_loops': 0, 'activity': [], 'messages': [], 'tasks': [], 'evidence': [],
           'analysis': None, 'initial_analysis': None, 'drift': None, 'scenarios': None, 'report': None, 'risk': None, 'triage': None,
           'reviews': [], 'human_review': None, 'directives': [], 'rejected': {}, 'report_history': [], 'gate_pending': False, 'version': 1}
    record(run, 'monitor', 'Volatility watch rule fired', fired[0]['text'], 'trigger')
    message(run, 'monitor', 'orchestrator', 'Volatility signal',
            {'event_id': rid, 'rules_fired': fired, 'affected_holdings': [T], 'vol_30d_pct': cur, 'vol_1y_avg_pct': hist,
             'ratio': round(ratio, 2), 'portfolio_loss': 0, 'as_of': iso(t0)}, None, 'event')
    STORE['run'] = run
    return run


def watch_step(run):
    """Low-priority flow: triage, a light check by Research and Portfolio, then a watch brief. No evidence-gate loop."""
    p, c = run['phase'], run['config']
    T, N, S, _ = names(run)
    h = HBY[T]
    hist, cur = c['vol_hist'], c['vol_now']
    if p == 'alerted':
        snap = snapshot()
        item = next(i for i in snap['items'] if i['ticker'] == T)
        checks = [
            {'state': 'ok', 'label': 'Portfolio loss so far', 'detail': 'None. Prices have not moved beyond normal ranges.'},
            {'state': 'ok', 'label': 'Policy limits', 'detail': f'{T} at {item["weight"]:.2f}% vs {h["max_weight"]:.1f}% limit; no breach.'},
            {'state': 'warn', 'label': 'Volatility', 'detail': f'{cur:.1f}% vs {hist:.1f}% average ({cur / hist:.2f}×), above the {VOL_RULE:g}× watch threshold.'},
        ]
        run['triage'] = {'priority': 'Low', 'checks': checks,
                         'decision': 'Low priority: run a light check and brief the analyst. No full investigation or evidence-gate loop is needed because nothing has to be explained yet.'}
        record(run, 'orchestrator', 'Triage: low priority', run['triage']['decision'], 'triage')
        task(run, 'research', f'Find why {T} volatility is rising: scheduled catalysts, options activity and news before {run["cutoff"][11:16]} UTC.',
             ['likely drivers', 'sources', 'upcoming dates'], {'ticker': T, 'vol_30d_pct': cur, 'vol_1y_avg_pct': hist})
        task(run, 'portfolio', f'Measure what higher volatility in {T} could cost the portfolio; check limit headroom.',
             ['position value', 'VaR then vs now', 'stress loss', 'limit headroom'], {'ticker': T})
        run['phase'], run['phase_label'] = 'w_planned', 'Light check · Research and Portfolio running in parallel'
    elif p == 'w_planned':
        t = open_task(run, 'research')
        ids = [add_evidence(run, 'Company release', 'Company investor relations', f'{N}: regulatory decision on lead therapy due in 14 days',
                            f'{N} confirmed that a regulatory decision on its lead therapy is expected in 14 days; the outcome is binary for the company.',
                            'Scheduled binary catalyst; a common cause of rising volatility', 300, T),
               add_evidence(run, 'Market data', 'Options market', f'{T} implied volatility 24%, up from 12% a month ago',
                            f'Options imply a larger move than usual around the decision date; put demand has risen.',
                            'Market expects a larger move ahead', 20, T),
               add_evidence(run, 'Market data', 'Market prices', f'{S} peers: volatility unchanged',
                            f'30-day volatility of {S} peers is in line with its 1-year average.',
                            'Rise is company-specific, not sector-wide', 15)]
        finish(run, t, {'event_summary': f'Volatility is rising ahead of a scheduled regulatory decision for {N}; options imply a larger move. Peers are calm, so this is company-specific.',
                        'evidence_ids': ids, 'drivers': ['Scheduled regulatory decision (binary)', 'Options positioning'], 'catalyst_in_days': 14},
               'Likely drivers found')
        run['phase'], run['phase_label'] = 'w_research_done', 'Drivers found'
    elif p == 'w_research_done':
        t = open_task(run, 'portfolio')
        snap = snapshot()
        item = next(i for i in snap['items'] if i['ticker'] == T)
        val = item['value']
        var_then, var_now = 1.65 * val * hist / 100 / math.sqrt(252), 1.65 * val * cur / 100 / math.sqrt(252)
        stress = val * 2 * cur / 100 / math.sqrt(12)
        run['risk'] = {'position_value': round(val, 2), 'weight': item['weight'], 'max_weight': h['max_weight'],
                       'var_then': round(var_then, 2), 'var_now': round(var_now, 2), 'stress_loss': round(stress, 2),
                       'stress_pct_nav': round(100 * stress / snap['nav'], 2), 'headroom_pp': round(h['max_weight'] - item['weight'], 2)}
        finish(run, t, run['risk'], 'Risk exposure measured')
        run['phase'], run['phase_label'] = 'w_risk_done', 'Risk measured'
    elif p == 'w_risk_done':
        write_watch_report(run, escalated=False)
    elif p == 'w_escalated':
        t = open_task(run, 'portfolio')
        snap = snapshot()
        item = next(i for i in snap['items'] if i['ticker'] == T)
        price, fee = STORE['prices'][T], c['fee_bps']
        def cut(frac, sid, name, tradeoff):
            sh = int(h['shares'] * frac)
            value = sh * price
            return {'id': sid, 'name': name, 'trades': [{'action': 'SELL', 'ticker': T, 'shares': sh, 'value': round(value, 2),
                    'weight_from': item['weight'], 'weight_to': round(item['weight'] * (1 - frac), 2)}],
                    'estimated_cost': round(value * fee / 10000, 2), 'cash_after': round(snap['cash'] + value, 2),
                    'summary': f'Sell about {sh:,} shares before the decision date.', 'tradeoff': tradeoff}
        items = [{'id': 'hold', 'name': 'Hold through the decision', 'trades': [], 'estimated_cost': 0,
                  'summary': 'No trades; keep monitoring.', 'tradeoff': f'Full exposure to a binary outcome; 2-sigma monthly move ≈ {money(run["risk"]["stress_loss"])}.'},
                 cut(0.5, 'half', 'Reduce position by half', 'Halves the binary risk; gives up half the upside if the decision is positive.')]
        run['scenarios'] = {'items': items, 'recommendation': 'Review a pre-emptive reduction',
                            'rationale': 'The analyst escalated the watch. A pre-emptive reduction before the decision date is worth reviewing; holding is also reasonable given no loss so far.',
                            'breaches': []}
        finish(run, t, run['scenarios'], 'Pre-emptive options ready')
        run['phase'], run['phase_label'] = 'w_options_done', 'Options ready'
    elif p == 'w_options_done':
        write_watch_report(run, escalated=True)
    else:
        raise ValueError('Nothing left to advance; the brief is with the analyst.')
    run['version'] += 1


def write_watch_report(run, escalated):
    c, T = run['config'], run['config']['primary']
    N, risk = HBY[T]['name'], run['risk']
    ev = {e['id']: e for e in run['evidence']}
    n = len(run['report_history']) + 1
    rec = 'Review a pre-emptive reduction' if escalated else 'Monitor'
    why = run['scenarios']['rationale'] if escalated else 'Volatility is elevated ahead of a scheduled decision, but there is no loss and no limit breach. Keep watching; no action is needed now.'
    run['report'] = {'kind': 'watch', 'escalated': escalated, 'version': n, 'event_id': run['id'], 'generated_at': now(), 'as_of': run['cutoff'],
                     'tickers': [T], 'driver': 'Volatility rising ahead of a scheduled regulatory decision', 'confidence': 'Medium',
                     'event_summary': run['rules'][0]['text'], 'vol_hist': c['vol_hist'], 'vol_now': c['vol_now'], 'risk': risk,
                     'explanation': f'Volatility in {N} is rising ahead of a regulatory decision due in 14 days. Options imply a larger move than usual, while sector peers are calm, so the risk is company-specific.',
                     'citations': [{'id': i, 'source': ev[i]['source'], 'headline': ev[i]['headline'], 'published_at': ev[i]['published_at']} for i in ev if ev[i]['admissible']],
                     'excluded': [], 'unresolved': ['Outcome of the regulatory decision'], 'hypotheses': [],
                     'watch_triggers': [f'{T} price moves ±5% in a session', f'30-day volatility above {round(c["vol_hist"] * 2.5)}%', 'Any change to the decision date', f'{T} weight within 0.5 pp of its {risk["max_weight"]:.0f}% limit'],
                     'scenarios': run['scenarios']['items'] if escalated else [], 'recommendation': rec, 'recommendation_rationale': why,
                     'impact': {'pnl_change': 0, 'nav_before': run['impact']['nav_before'], 'nav_after': run['impact']['nav_after'], 'nav_change_pct': 0, 'holdings': [], 'breaches': []},
                     'research_passes': 1, 'task_ids': [t['id'] for t in run['tasks']], 'analyst_directives': [],
                     'human_approval_required': True, 'trade_executed': False, 'mode': 'advisory only'}
    run['report_history'].append({'version': n, 'driver': run['report']['driver'], 'confidence': 'Medium', 'classification': 'watch',
                                  'recommendation': rec, 'unresolved': run['report']['unresolved'], 'cause': 'escalation' if escalated else 'initial',
                                  'sources': len(run['report']['citations']), 'generated_at': now()})
    run['case_status'] = 'Escalated brief ready' if escalated else 'Watch brief ready'
    message(run, 'orchestrator', 'human_reviewer', f'{"Escalated brief" if escalated else "Watch brief"} v{n}', run['report'], 'FINAL', 'advisory')
    record(run, 'orchestrator', 'Watch brief sent' if not escalated else 'Escalated brief sent', why, 'final')
    run['phase'], run['phase_label'], run['status'] = 'finalized', run['case_status'], 'awaiting_review'


def archive(run):
    if any(c['id'] == run['id'] for c in STORE['history']):
        return
    STORE['history'].insert(0, {'id': run['id'], 'date': run['created_at'][:10], 'tickers': run['config']['tickers'],
                                'trigger': run['trigger_summary'],
                                'outcome': (run['report']['driver'] + ' · ' + run['report']['recommendation']) if run['report'] else 'Closed before report',
                                'status': 'Closed · ' + (run['human_review']['decision_label'] if run['human_review'] else 'no review')})


# ---------------------------------------------------------------- agent steps
def names(run):
    c = run['config']
    t = c['primary']
    return t, HBY[t]['name'], HBY[t]['sector'], c['moves'][t]


def portfolio_calc(run):
    c = run['config']
    snap = snapshot()
    nav = snap['nav']
    fee = c['fee_bps'] / 10000
    impact = []
    for i in snap['items']:
        if i['ticker'] in c['moves']:
            impact.append({'ticker': i['ticker'], 'return_pct': c['moves'][i['ticker']],
                           'pnl_change': round(i['value'] - i['shares'] * i['prev_close'], 2),
                           'weight_before': round(100 * i['shares'] * i['prev_close'] / run['impact']['nav_before'], 4),
                           'weight_after': i['weight'], 'target_weight': i['target_weight'], 'max_weight': i['max_weight'],
                           'breach': i['breach'], 'drift_pp': round(i['weight'] - i['target_weight'], 4)})
    breaches = [i for i in snap['items'] if i['breach']] + [s for s in snap['sectors'] if s['breach']]

    def scenario(kind):
        trades, cost = [], 0.0
        for i in snap['items']:
            if kind == 'target' and i['ticker'] in c['moves']:
                goal = i['target_weight']
            elif kind == 'cap' and i['breach']:
                goal = i['max_weight'] - 0.25
            else:
                continue
            delta = i['value'] - nav * goal / 100
            if abs(delta) < 1:
                continue
            trades.append({'ticker': i['ticker'], 'action': 'SELL' if delta > 0 else 'BUY', 'value': round(abs(delta), 2),
                           'shares': round(abs(delta) / i['price']), 'weight_from': i['weight'], 'weight_to': goal})
            cost += abs(delta) * fee
        net_cash = sum(t['value'] if t['action'] == 'SELL' else -t['value'] for t in trades) - cost
        return {'trades': trades, 'estimated_cost': round(cost, 2), 'net_cash_flow': round(net_cash, 2),
                'cash_after': round(CASH + net_cash, 2), 'funded_from_cash': CASH + net_cash >= 0}
    return snap, impact, breaches, scenario


def phase_step(run):
    if run['config'].get('mode') == 'watch':
        return watch_step(run)
    p = run['phase']
    c = run['config']
    T, N, S, R = names(run)
    tick_list = ', '.join(c['tickers'])
    if p == 'alerted':
        task(run, 'research', f'Find company, sector and macro developments that could explain the move in {tick_list} before {run["cutoff"][11:16]} UTC.',
             ['event summary', 'evidence ledger (source, publication time, claim, relevance)', 'contradictions', 'gaps'],
             {'tickers': c['tickers'], 'moves_pct': c['moves'], 'benchmark_pct': c['benchmark_return']})
        task(run, 'portfolio', f'Quantify exposure and P&L impact for {tick_list}; test position and sector limits.',
             ['P&L change', 'updated weights', 'limit status'], {'tickers': c['tickers']})
        run['phase'], run['phase_label'] = 'planned', 'Plan set · Research and Portfolio running in parallel'
        record(run, 'orchestrator', 'Investigation plan established',
               'Research and the initial Portfolio exposure check are independent, so they were dispatched in parallel.', 'plan')
    elif p == 'planned':
        t = open_task(run, 'research')
        sig = c['initial_signal']
        verb = 'raised' if R > 0 else 'cut'
        if sig == 'company':
            ids = [add_evidence(run, 'Company filing', 'SEC EDGAR · Form 8-K', f'{N} {verb} full-year guidance',
                                f'{N} filed an 8-K {"raising" if R > 0 else "cutting"} FY2026 revenue guidance; the filing precedes the start of the price move.',
                                'Direct, contemporaneous company-specific disclosure', 22, T),
                   add_evidence(run, 'Company release', 'Company investor relations', f'{N} investor update',
                                f'Press release with updated outlook published alongside the filing; management call scheduled for 16:30 ET.',
                                'Corroborates the filing; primary source', 20, T),
                   add_evidence(run, 'Market data', 'Market prices', f'{S} peer basket {0.7 if R > 0 else -0.6:+.1f}%',
                                f'{S} peers moved {0.7 if R > 0 else -0.6:+.1f}% over the same window versus {T} {R:+.1f}%.',
                                'Peer divergence points to a company-specific driver', 2)]
            result = {'event_summary': f'{T} moved {R:+.1f}% after a company disclosure; peers were broadly flat.',
                      'evidence_ids': ids, 'company_disclosure': 'found', 'contradictions': [],
                      'gaps': ['Size of guidance change versus consensus not yet quantified']}
        else:
            peer = round(0.85 * sum(c['moves'].values()) / len(c['moves']), 1)
            ids = [add_evidence(run, 'Market data', 'Market prices', f'{S} peers also moved {peer:+.1f}%',
                                f'Equal-weight {S} peer basket returned {peer:+.1f}% over the alert window.',
                                'Co-movement suggests a shared driver; not an explanation by itself', 3)]
            for tk in c['tickers']:
                ids.append(add_evidence(run, 'Filing search', 'SEC EDGAR · company filings', f'No new filing from {HBY[tk]["name"]}',
                                        f'No 8-K, press release or investor-relations update from {HBY[tk]["name"]} in the 24 hours before the move.',
                                        'Absence of a company catalyst in searched sources (does not prove none exists)', 1, tk))
            add_evidence(run, 'Social media', 'Unverified post', f'Claim of {T} supplier issue',
                         'Anonymous post alleging a supplier problem; no named source and no verifiable publication time.',
                         'Not usable', None, T, False, 'No verifiable source or timestamp')
            result = {'event_summary': f'{tick_list} moved with {S} peers; no company-specific catalyst located in the first pass.',
                      'evidence_ids': ids, 'company_disclosure': 'not found', 'excluded': [run['evidence'][-1]['id']],
                      'contradictions': ['An unverified post claims a company-specific issue (excluded)'],
                      'gaps': ['No verified direct catalyst', 'Sector and macro explanations not yet tested']}
        finish(run, t, result, 'First-pass evidence returned')
        run['phase'], run['phase_label'] = 'research_done', 'First-pass research returned'
    elif p == 'research_done':
        t = open_task(run, 'portfolio')
        snap, impact, breaches, _ = portfolio_calc(run)
        run['drift'] = {'impact': impact, 'nav_after': snap['nav'], 'pnl_change': run['impact']['pnl_change'],
                        'breaches': [b.get('ticker') or b.get('sector') for b in breaches],
                        'sectors': [{'sector': s['sector'], 'weight': s['weight'], 'limit': s['limit'], 'breach': s['breach']} for s in snap['sectors']]}
        finish(run, t, {'pnl_change': run['impact']['pnl_change'], 'nav_after': snap['nav'], 'holdings': impact,
                        'limit_breaches': run['drift']['breaches']}, 'Exposure and P&L impact calculated')
        run['phase'], run['phase_label'] = 'initial_workers_done', 'Initial worker results in'
    elif p == 'initial_workers_done':
        t = task(run, 'analysis', 'Rank company-specific, sector-wide and macro explanations using admitted evidence only.',
                 ['ranked hypotheses', 'supporting/contradicting evidence', 'confidence', 'needs_more_research'],
                 {'evidence_ids': [e['id'] for e in run['evidence'] if e['admissible']]})
        ids = [e['id'] for e in run['evidence'] if e['admissible']]
        if c['initial_signal'] == 'company':
            a = {'driver': 'Company-specific disclosure', 'classification': 'company-specific', 'confidence': 'High',
                 'hypotheses': [{'name': 'Company-specific', 'rank': 1, 'support': ids[:2], 'contradict': [], 'assessment': 'Contemporaneous filing and release; peers diverged'},
                                {'name': 'Sector-wide', 'rank': 2, 'support': [], 'contradict': [ids[2]], 'assessment': 'Peers did not move comparably'},
                                {'name': 'Macro', 'rank': 3, 'support': [], 'contradict': [ids[2]], 'assessment': 'No sign of broad market move'}],
                 'evidence_ids': ids, 'needs_more_research': False,
                 'implications': [f'Move likely persists with the guidance change; {T} weight is now policy-relevant'],
                 'unresolved': ['Magnitude of guidance change relative to expectations'],
                 'rationale': 'A timestamped company filing and release precede the move and peers diverged. This supports a company-specific explanation; the size of the reaction is still a judgement.'}
        else:
            a = {'driver': 'Unresolved: sector or macro', 'classification': 'unresolved', 'confidence': 'Low',
                 'hypotheses': [{'name': 'Sector-wide', 'rank': 1, 'support': [ids[0]], 'contradict': [], 'assessment': 'Peers moved similarly, but no sector catalyst identified'},
                                {'name': 'Company-specific', 'rank': 2, 'support': [], 'contradict': ids[1:], 'assessment': 'No verified company disclosure'},
                                {'name': 'Macro', 'rank': 3, 'support': [], 'contradict': [], 'assessment': 'Not yet tested'}],
                 'evidence_ids': ids, 'needs_more_research': True,
                 'implications': ['Cannot yet judge whether the move is transitory'],
                 'unresolved': ['What drove the peer move?', 'Any macro release in the window?'],
                 'rationale': 'Peer co-movement shows the move is shared but does not explain it. A targeted sector and macro search is needed before drawing a conclusion.'}
        run['initial_analysis'] = copy.deepcopy(a)
        run['analysis'] = a
        finish(run, next(x for x in run['tasks'] if x['id'] == t), a, 'Explanations ranked')
        record(run, 'orchestrator', 'Evidence gate: ' + ('needs more research' if a['needs_more_research'] else 'sufficient to proceed'), a['rationale'], 'gate')
        run['phase'], run['phase_label'] = 'analysis_done', 'Evidence gate evaluated'
        enter_gate(run)
    elif p in ('analysis_done', 'reanalysis_done'):
        if run['analysis']['needs_more_research'] and run['loops'] < run['max_loops']:
            run['loops'] += 1
            q = {1: f'No verified company catalyst. Investigate contemporaneous {S} sector developments and scheduled macro releases.',
                 2: 'Run a final check for contradicting sources and any late company disclosure; state remaining gaps explicitly.',
                 3: 'Reviewer follow-up: re-check sector and company sources for anything published before the cutoff.'}[min(run['loops'], 3)]
            if run.get('reviewer_question'):
                q = 'Reviewer follow-up: ' + run.pop('reviewer_question')
            task(run, 'research', q, ['new evidence', 'source IDs', 'remaining uncertainty'], {'gap': run['analysis']['unresolved']})
            record(run, 'orchestrator', f'Replanned · research pass {run["loops"] + 1}',
                   'Changed the question to target the specific gap instead of repeating the broad search.', 'replan')
            run['phase'], run['phase_label'] = 'replan_sent', f'Follow-up research #{run["loops"]} requested'
        else:
            if run['analysis']['needs_more_research']:
                run['analysis']['needs_more_research'] = False
                record(run, 'orchestrator', 'Research budget reached', 'Three research passes used; proceeding with the explanation explicitly unresolved.', 'gate')
            request_scenarios(run)
    elif p == 'replan_sent':
        t = open_task(run, 'research')
        have_sector = any(e['category'] == 'Industry news' for e in run['evidence'])
        if c['initial_signal'] == 'company':
            result = {'new_evidence_ids': [], 'supported_hypothesis': 'company-specific',
                      'remaining_gap': 'No contradicting source found; the size of the reaction remains a judgement.',
                      'searches': ['contradicting sources', 'peer news']}
        elif run['followup_signal'] == 'sector' and not have_sector:
            new = [add_evidence(run, 'Industry news', 'Financial news', f'{S} industry data prompts sector repricing',
                                f'An industry data release ahead of the move was followed by broad repricing across {S} names.',
                                'Plausible shared catalyst; association, not proof', 38),
                   add_evidence(run, 'Market data', 'Market prices', f'{S} sector index {0.9 * R:+.1f}%',
                                f'The {S} sector index moved {0.9 * R:+.1f}% over the same interval.',
                                'Confirms sector-wide scope', 2)]
            result = {'new_evidence_ids': new, 'supported_hypothesis': 'sector-wide', 'remaining_gap': 'Association does not prove causation.'}
        else:
            have_macro = any(e['category'] == 'Macro calendar' for e in run['evidence'])
            new = [add_evidence(run, 'Macro calendar', 'Economic calendar', 'No scheduled macro release in window',
                                'No scheduled central-bank, inflation or labor release fell inside the alert window.',
                                'Rules out a scheduled macro catalyst', 45)] if not have_macro and not have_sector else []
            result = {'new_evidence_ids': new, 'supported_hypothesis': 'sector-wide' if have_sector else None,
                      'remaining_gap': 'No further sources beyond the industry release; persistence of the sector move is unknown.' if have_sector
                      else 'No timely, verifiable company, sector or macro catalyst found.',
                      'searches': ['industry news', 'economic calendar'] if run['loops'] == 1 else ['contradicting sources', 'late disclosures']}
        finish(run, t, result, f'Targeted research pass {run["loops"] + 1} returned')
        run['phase'], run['phase_label'] = 'followup_done', f'Follow-up research #{run["loops"]} returned'
    elif p == 'followup_done':
        tid = task(run, 'analysis', 'Re-rank explanations with the new evidence and decide whether more research could change the outcome.',
                   ['classification', 'confidence', 'uncertainty', 'needs_more_research'])
        ids = [e['id'] for e in run['evidence'] if e['admissible']]
        if c['initial_signal'] == 'company':
            a = copy.deepcopy(run['analysis'])
            a['needs_more_research'] = False
            a['rationale'] = a['rationale'].split(' A follow-up')[0] + ' A follow-up search found no contradicting sources.'
        elif run['followup_signal'] == 'sector' and any(e['category'] == 'Industry news' for e in run['evidence']):
            a = {'driver': 'Sector-wide repricing', 'classification': 'sector-wide', 'confidence': 'Medium',
                 'hypotheses': [{'name': 'Sector-wide', 'rank': 1, 'support': ids[-2:] + [ids[0]], 'contradict': [], 'assessment': 'Industry release and sector index align with the move'},
                                {'name': 'Company-specific', 'rank': 2, 'support': [], 'contradict': ids[1:-2], 'assessment': 'No verified company disclosure'},
                                {'name': 'Macro', 'rank': 3, 'support': [], 'contradict': [], 'assessment': 'Cannot fully rule out broader forces'}],
                 'evidence_ids': ids, 'needs_more_research': False,
                 'implications': [f'Exposure to {S} as a group is the relevant risk, not a single-name issue'],
                 'unresolved': ['Persistence of the sector move'],
                 'rationale': f'The industry release and sector index make a {S} sector repricing the best-supported explanation. This is an association; causation is not proven.'}
        else:
            again = run['loops'] < 2
            a = {'driver': 'Insufficient evidence', 'classification': 'unresolved', 'confidence': 'Unresolved',
                 'hypotheses': [{'name': 'Sector-wide', 'rank': 1, 'support': [ids[0]], 'contradict': [], 'assessment': 'Peer move noted; no catalyst'},
                                {'name': 'Company-specific', 'rank': 2, 'support': [], 'contradict': ids[1:], 'assessment': 'No verifiable source'},
                                {'name': 'Macro', 'rank': 3, 'support': [], 'contradict': [e for e in ids if e not in ids[:1 + len(c['tickers'])]], 'assessment': 'No scheduled release in window'}],
                 'evidence_ids': ids, 'needs_more_research': again,
                 'implications': ['Treat as unexplained; rely on policy limits rather than a thesis'],
                 'unresolved': ['Cause of the move'],
                 'rationale': 'A final targeted search is warranted before stopping.' if again else
                              'Two targeted passes did not establish a cause. Stopping the bounded investigation and reporting the cause as unresolved.'}
        prior = [e for d in run['directives'] for e in d.get('effects', [])]   # keep what analyst requests already established
        if run.get('rejected') or prior:
            a = reconcile(run, a, prior, a['hypotheses'][0]['name'])
        run['analysis'] = a
        finish(run, next(x for x in run['tasks'] if x['id'] == tid), a, f'Explanations re-ranked · pass {run["loops"]}')
        record(run, 'orchestrator', 'Evidence gate: ' + ('further research' if a['needs_more_research'] else 'proceed with stated uncertainty'), a['rationale'], 'gate')
        run['phase'], run['phase_label'] = 'reanalysis_done', 'Updated explanation evaluated'
        enter_gate(run)
    elif p == 'portfolio_requested':
        t = open_task(run, 'portfolio')
        snap, impact, breaches, scenario = portfolio_calc(run)
        tgt, cap = scenario('target'), scenario('cap')
        incomplete = run['analysis']['classification'] == 'unresolved'
        max_drift = max((abs(i['drift_pp']) for i in impact), default=0)
        if run['severity'] == 'critical':
            rec, why = 'Review for rebalancing', (f'Losses exceed the critical threshold (portfolio value {run["impact"]["nav_change_pct"]:+.2f}%). '
                                                  'A risk review of the affected positions is required regardless of the cause.')
        elif breaches:
            rec, why = 'Review for rebalancing', 'A policy limit is breached; this is flagged regardless of the cause of the move.'
        elif max_drift > 1.0 or incomplete:
            rec, why = 'Monitor', ('Weights drifted more than 1 pp from target but remain within limits.' if max_drift > 1.0 else '') + \
                                  (' The cause is unresolved, so no thesis-driven change is proposed.' if incomplete else '')
        else:
            rec, why = 'Hold', 'Weights remain close to target and within all limits.'
        scenarios = [{'id': 'hold', 'name': 'Hold', 'trades': [], 'estimated_cost': 0,
                      'summary': 'No trades. ' + ('Breach remains open.' if breaches else 'All limits remain satisfied.'),
                      'tradeoff': 'No costs; keeps current exposure to the event.'},
                     dict(tgt, id='target', name='Rebalance affected holdings to target',
                          summary=f'{len(tgt["trades"])} trade(s) returning affected holdings to target weight.',
                          tradeoff='Restores policy allocation; incurs costs and acts before the cause is fully established.' if incomplete
                          else 'Restores policy allocation; incurs costs and may realize gains or losses.')]
        if cap['trades']:
            scenarios.append(dict(cap, id='cap', name='Trim to limit only', summary='Minimum trade to bring breached positions 0.25 pp under their limit.',
                                  tradeoff='Smallest trade that clears the breach; leaves the position above target.'))
        run['scenarios'] = {'items': scenarios, 'recommendation': rec, 'rationale': why.strip(),
                            'breaches': [b.get('ticker') or b.get('sector') for b in breaches]}
        finish(run, t, run['scenarios'], 'Hold versus rebalancing scenarios ready')
        run['phase'], run['phase_label'] = 'portfolio_done', 'Decision scenarios ready'
    elif p == 'portfolio_done':
        a, sc, d = run['analysis'], run['scenarios'], run['drift']
        incomplete = a['classification'] == 'unresolved'
        ev = {e['id']: e for e in run['evidence']}
        run['report'] = {
            'event_id': run['id'], 'generated_at': now(), 'as_of': run['cutoff'],
            'tickers': c['tickers'], 'driver': a['driver'], 'confidence': a['confidence'],
            'event_summary': ', '.join('{} {:+.1f}%'.format(t, c['moves'][t]) for t in c['tickers']) + ' versus benchmark {:+.1f}% at {} UTC. Rules fired: '.format(c['benchmark_return'], run['cutoff'][11:16]) + '; '.join(f['text'] for f in run['rules']) + '.',
            'impact': {'pnl_change': run['impact']['pnl_change'], 'nav_before': run['impact']['nav_before'], 'nav_after': run['impact']['nav_after'],
                       'nav_change_pct': run['impact']['nav_change_pct'], 'holdings': d['impact'], 'breaches': sc['breaches']},
            'explanation': a['rationale'], 'hypotheses': a['hypotheses'], 'unresolved': a['unresolved'],
            'citations': [{'id': i, 'source': ev[i]['source'], 'headline': ev[i]['headline'], 'published_at': ev[i]['published_at']} for i in a['evidence_ids']],
            'excluded': [{'id': e['id'], 'reason': e['exclusion_reason']} for e in run['evidence'] if not e['admissible']],
            'scenarios': sc['items'], 'recommendation': sc['recommendation'], 'recommendation_rationale': sc['rationale'],
            'research_passes': run['loops'] + 1, 'task_ids': [t['id'] for t in run['tasks']],
            'analyst_directives': [{'id': x['id'], 'kind': x['kind'], 'text': x['text'], 'hypothesis': x.get('hypothesis'), 'answer': x.get('answer')}
                                   for x in run['directives']],
            'human_approval_required': True, 'trade_executed': False, 'mode': 'advisory only'}
        run['case_status'] = 'Ready for review — evidence incomplete' if incomplete else 'Ready for review'
        n = len(run['report_history']) + 1
        last_dir = run['directives'][-1] if run['directives'] else None
        cause = last_dir['id'] if last_dir and not any(h.get('cause') == last_dir['id'] for h in run['report_history']) else ('initial' if n == 1 else 'follow-up')
        run['report']['version'] = n
        run['report_history'].append({'version': n, 'driver': a['driver'], 'confidence': a['confidence'], 'classification': a['classification'],
                                      'recommendation': sc['recommendation'], 'unresolved': list(a['unresolved']), 'cause': cause,
                                      'sources': len([e for e in run['evidence'] if e['admissible']]), 'generated_at': now()})
        message(run, 'orchestrator', 'human_reviewer', f'Report v{n}', run['report'], 'FINAL', 'advisory')
        record(run, 'orchestrator', 'Advisory ready for review', 'Evidence, portfolio impact, scenarios and uncertainty combined into a one-page report.', 'final')
        run['phase'], run['phase_label'], run['status'] = 'finalized', run['case_status'], 'awaiting_review'
    elif p == 'directive_received':
        d = run['directives'][-1]
        if d['kind'] == 'reject':
            tid = task(run, 'analysis', f'Re-rank explanations without the “{d["hypothesis"]}” hypothesis, which the analyst rejected.',
                       ['ranked hypotheses', 'confidence', 'uncertainty'], {'directive_id': d['id'], 'rejected': d['hypothesis'], 'reason': d['text']})
        else:
            obj = f'Analyst question: {d["text"]}' if d['kind'] == 'question' else f'Analyst-directed investigation: {FOCUS_LABEL[d["topic"]]}.'
            tid = task(run, 'research', obj, ['answer', 'new evidence', 'source IDs', 'remaining uncertainty'],
                       {'directive_id': d['id'], 'topic': d['topic'], 'evidence_cutoff': run['cutoff']})
        d['task_id'] = tid
        record(run, 'orchestrator', f'Routed analyst request {d["id"]} → {"Analysis" if d["kind"] == "reject" else "Research"} Worker',
               'The Orchestrator turned the analyst request into a bounded worker task with the same evidence cutoff.', 'directive', tid)
        run['phase'], run['phase_label'] = 'directive_sent', f'Working on analyst request {d["id"]}'
    elif p == 'directive_sent':
        d = run['directives'][-1]
        if d['kind'] == 'reject':
            t = next(x for x in run['tasks'] if x['id'] == d['task_id'])
            a = reconcile(run, run['analysis'], [], run['analysis']['hypotheses'][0]['name'])
            run['analysis'] = a
            finish(run, t, a, f'Explanations re-ranked without {d["hypothesis"]}')
            run['phase'], run['phase_label'] = 'directive_reranked', 'Explanations re-ranked for the analyst'
        else:
            t = next(x for x in run['tasks'] if x['id'] == d['task_id'])
            new_ids, effects, answer = research_topic(run, d)
            d['effects'], d['research_answer'], d['new_evidence'] = effects, answer, new_ids
            finish(run, t, {'answer': answer, 'new_evidence_ids': new_ids, 'topic': d['topic']}, f'Answer researched for {d["id"]}')
            run['phase'], run['phase_label'] = 'directive_research_done', f'Research answered analyst request {d["id"]}'
    elif p == 'directive_research_done':
        d = run['directives'][-1]
        tid = task(run, 'analysis', f'Re-rank explanations with the evidence gathered for analyst request {d["id"]}.',
                   ['ranked hypotheses', 'confidence', 'uncertainty'], {'directive_id': d['id'], 'new_evidence_ids': d['new_evidence']})
        a = reconcile(run, run['analysis'], d['effects'], run['analysis']['hypotheses'][0]['name'])
        run['analysis'] = a
        finish(run, next(x for x in run['tasks'] if x['id'] == tid), a, 'Explanations re-ranked with new evidence')
        run['phase'], run['phase_label'] = 'directive_reranked', 'Explanations re-ranked for the analyst'
    elif p == 'directive_reranked':
        d, a = run['directives'][-1], run['analysis']
        lead = d.get('research_answer') or f'The {d["hypothesis"]} explanation is set aside as you asked.'
        d['answer'] = f'{lead} Current best explanation: {a["driver"]} ({a["confidence"]} confidence).'
        d['status'], d['answered_at'] = 'answered', now()
        message(run, 'orchestrator', 'analyst', f'Answer to {d["id"]}', {'answer': d['answer'], 'driver': a['driver'], 'confidence': a['confidence'],
                'unresolved': a['unresolved'], 'evidence_ids': d.get('new_evidence', [])}, d['id'], 'answer')
        record(run, 'orchestrator', f'Answered analyst request {d["id"]}', d['answer'], 'directive')
        if run['config'].get('gate_mode') == 'manual':
            run['phase'], run['phase_label'] = 'reanalysis_done', 'Re-checking the evidence after the analyst request'
            enter_gate(run)
        elif a['needs_more_research'] and run['loops'] < run['max_loops']:
            run['phase'], run['phase_label'] = 'reanalysis_done', 'Resuming the planned follow-up research'
        else:
            request_scenarios(run)
    else:
        raise ValueError('Nothing left to advance; the case is with the reviewer.')
    run['version'] += 1


# ---------------------------------------------------------------- evidence gate decided by the presenter (demo stage)
def enter_gate(run):
    if run['config'].get('gate_mode') != 'manual':
        return
    a = run['analysis']
    ev = {e['id']: e for e in run['evidence']}
    adm = [e for e in run['evidence'] if e['admissible']]
    exc = [e for e in run['evidence'] if not e['admissible']]
    top = next((h for h in a['hypotheses'] if not h.get('rejected')), None)
    sup = [ev[i] for i in (top['support'] if top else []) if i in ev]
    con = top['contradict'] if top else []
    on_time = [e for e in adm if e['published_at'] and e['published_at'] <= run['cutoff']]
    kinds = {e['category'] for e in sup}
    passes = sum(1 for t in run['tasks'] if t['agent'] == 'research' and not t['inputs'].get('directive_id'))
    checks = [
        {'state': 'ok' if len(on_time) == len(adm) else 'fail', 'label': 'Sources published before the event cutoff',
         'detail': f'{len(on_time)} of {len(adm)} admitted sources are timestamped before {run["cutoff"][11:16]} UTC.'},
        {'state': 'ok', 'label': 'Unverifiable sources excluded',
         'detail': f'{len(exc)} excluded ({"; ".join(e["exclusion_reason"] for e in exc)}).' if exc else 'None needed excluding.'},
        {'state': 'ok' if len(sup) >= 2 else 'warn' if sup else 'fail', 'label': 'Leading explanation is backed by evidence',
         'detail': (f'{top["name"]}: {len(sup)} supporting source{"s" if len(sup) != 1 else ""} ({", ".join(e["id"] for e in sup)}).' if sup else
                    f'{top["name"]}: no supporting source yet.' if top else 'No explanation left open.')},
        {'state': 'ok' if not con else 'warn', 'label': 'No evidence contradicts it',
         'detail': 'Nothing in the ledger contradicts it.' if not con else f'{len(con)} source(s) point the other way ({", ".join(con)}).'},
        {'state': 'ok' if len(kinds) >= 2 else 'warn' if kinds else 'fail', 'label': 'Independent kinds of source',
         'detail': f'{len(kinds)} kind(s): {", ".join(sorted(kinds)) or "none"}.'},
        {'state': 'ok' if a['confidence'] in ('High', 'Medium') else 'fail', 'label': 'Confidence high enough to report',
         'detail': f'{a["confidence"]} confidence in “{a["driver"]}”.'},
    ]
    budget_left = run['loops'] < run['max_loops']
    weak = any(c['state'] == 'fail' for c in checks)
    run['gate_checks'] = checks
    run['gate_budget'] = {'used': passes, 'max': run['max_loops'] + 1, 'left': budget_left}
    run['gate_pending'] = True
    run['gate_suggestion'] = 'reject' if (weak or a['needs_more_research']) and budget_left else 'accept'
    run['gate_reason'] = ('Evidence is not strong enough yet; a narrower research pass could still change the answer.' if run['gate_suggestion'] == 'reject'
                          else 'Evidence supports the explanation well enough to report.' if not weak
                          else 'Gaps remain, but the research budget is used; report the explanation with its uncertainty.')
    record(run, 'orchestrator', 'Evidence checked: ' + ('recommends more research' if run['gate_suggestion'] == 'reject' else 'recommends reporting'),
           ' · '.join(f'{"✓" if c["state"] == "ok" else "!" if c["state"] == "warn" else "✗"} {c["label"]}' for c in checks), 'gate_check')
    run['phase_label'] = 'Orchestrator is checking the evidence'


def gate_decide(run, body):
    if not run.get('gate_pending'):
        raise ValueError('There is no evidence check waiting for a decision.')
    decision = body.get('decision')
    if decision not in ('accept', 'reject'):
        raise ValueError('Decision must be accept or reject.')
    a = run['analysis']
    if decision == 'reject':
        if run['loops'] >= run['max_loops']:
            raise ValueError('The research budget (3 passes) is used. The evidence has to be accepted with its gaps.')
        a['needs_more_research'] = True
        title, detail = 'Evidence rejected: not enough to report', 'The Orchestrator sends Research back with a narrower question before writing the report.'
    else:
        a['needs_more_research'] = False
        title = 'Evidence accepted: ready to report'
        detail = 'The explanation is reported with its stated uncertainty.' if a['classification'] == 'unresolved' else 'The evidence supports the explanation well enough to report.'
    run['gate_pending'] = False
    run['gate_history'] = run.get('gate_history', []) + [{'decision': decision, 'suggested': run.get('gate_suggestion'), 'driver': a['driver'], 'confidence': a['confidence'], 'checks': run.get('gate_checks', []), 'at': now()}]
    record(run, 'orchestrator', title, detail, 'gate_decision')
    run['phase_label'] = title
    run['version'] += 1


# ---------------------------------------------------------------- analyst direction (through the Orchestrator)
DIRECT_PHASES = ('analysis_done', 'reanalysis_done', 'portfolio_requested', 'portfolio_done', 'finalized')
MAX_DIRECTIVES = 4
FOCUS_LABEL = {'company': 'company filings and investor relations', 'sector': 'sector peers and industry news',
               'macro': 'the macro and economic calendar', 'rumor': 'the excluded supplier claim', 'general': 'the current evidence'}
HYP_DRIVER = {'Company-specific': ('Company-specific disclosure', 'company-specific'), 'Sector-wide': ('Sector-wide repricing', 'sector-wide'),
              'Macro': ('Macro-driven move', 'macro')}


def direct_status(run):
    if run['status'] not in ('active', 'awaiting_review'):
        return False, 'The case is closed.'
    if run['config'].get('mode') == 'watch':
        return False, 'A watch brief is acknowledged or escalated rather than steered.'
    if run['config'].get('gate_mode') == 'manual' and run['status'] != 'awaiting_review':
        return False, 'You can steer the investigation once the report is ready.'
    if run['phase'] not in DIRECT_PHASES:
        if not run['analysis']:
            return False, 'You can direct the investigation once the first findings are in.'
        return False, 'An agent is working on a task. You can send a request when it finishes.'
    if len(run['directives']) >= MAX_DIRECTIVES:
        return False, f'Request limit reached ({MAX_DIRECTIVES} per case).'
    return True, ''


def classify_question(text):
    t = text.lower()
    for topic, words in (('rumor', ('supplier', 'rumor', 'rumour', 'post', 'social', 'twitter')),
                         ('macro', ('macro', 'rate', 'fed', 'inflation', 'cpi', 'jobs', 'economic', 'central bank', 'yield')),
                         ('sector', ('sector', 'peer', 'industry', 'index', 'competitor')),
                         ('company', ('filing', 'disclos', 'guidance', '8-k', 'company', 'management', 'earnings', 'press', 'announce'))):
        if any(w in t for w in words):
            return topic
    return 'general'


def direct(run, body):
    ok, why = direct_status(run)
    if not ok:
        raise ValueError(why)
    kind = body.get('kind')
    text = str(body.get('text', '')).strip()[:280]
    d = {'id': f'D-{len(run["directives"]) + 1:03}', 'kind': kind, 'text': text, 'at': now(), 'status': 'sent', 'answer': None}
    if kind == 'question':
        if len(text) < 3:
            raise ValueError('Type a question for the Orchestrator.')
        d['topic'] = classify_question(text)
        title = f'Question: {text}'
    elif kind == 'focus':
        if body.get('focus') not in ('company', 'sector', 'macro'):
            raise ValueError('Choose company, sector or macro.')
        d['topic'] = body['focus']
        d['text'] = text or f'Investigate {FOCUS_LABEL[d["topic"]]}.'
        title = f'Direct investigation: {FOCUS_LABEL[d["topic"]]}'
    elif kind == 'reject':
        live = [h['name'] for h in run['analysis']['hypotheses'] if not h.get('rejected')]
        if body.get('hypothesis') not in live:
            raise ValueError('That explanation is not open.')
        d['hypothesis'] = body['hypothesis']
        d['text'] = text or 'No reason given.'
        run['rejected'][d['hypothesis']] = d['text']
        title = f'Reject hypothesis: {d["hypothesis"]}'
    else:
        raise ValueError('Unknown request.')
    for t in run['tasks']:
        if t['status'] == 'queued' and t['agent'] == 'portfolio':
            t['status'] = 'superseded'
    run['directives'].append(d)
    message(run, 'analyst', 'orchestrator', title, {'request_id': d['id'], 'kind': kind, 'text': d['text'],
            'topic': d.get('topic'), 'hypothesis': d.get('hypothesis')}, d['id'], 'directive')
    record(run, 'human', f'Analyst request {d["id"]} · {kind}', d['text'], 'directive')
    run['report'] = None
    run['phase'], run['phase_label'], run['status'], run['case_status'] = 'directive_received', f'Analyst request {d["id"]} received', 'active', 'Investigating'
    run['version'] += 1


def research_topic(run, d):
    T, N, S, R = names(run)
    c, topic = run['config'], d['topic']
    ev = run['evidence']
    has = lambda cat: [e['id'] for e in ev if e['category'] == cat and e['admissible']]
    new, eff = [], []
    if topic == 'company':
        if c['initial_signal'] == 'company':
            ids = has('Company filing') + has('Company release')
            return [], [], f'Yes. {N} filed a disclosure before the move ({", ".join(ids)}), and its release corroborates it.'
        nid = add_evidence(run, 'Company check', 'Company investor relations', f'No investor update from {N}',
                           f'The {N} newsroom and events calendar show no release, call or update before the cutoff.',
                           'Further weakens a company-specific explanation', 6, T)
        ids = has('Filing search')
        return [nid], [('Company-specific', 'contradict', nid)], \
            f'No company disclosure was found in filings ({", ".join(ids)}) or investor relations ({nid}). A company-specific cause stays unsupported.'
    if topic == 'sector':
        news = has('Industry news')
        if news:
            return [], [], f'Yes. An industry data release ({news[0]}) preceded broad {S} repricing, and the sector index confirms the scope.'
        if run['followup_signal'] == 'sector':
            a = add_evidence(run, 'Industry news', 'Financial news', f'{S} industry data prompts sector repricing',
                             f'An industry data release ahead of the move was followed by broad repricing across {S} names.',
                             'Plausible shared catalyst; association, not proof', 38)
            b = add_evidence(run, 'Market data', 'Market prices', f'{S} sector index {0.9 * R:+.1f}%',
                             f'The {S} sector index moved {0.9 * R:+.1f}% over the same interval.', 'Confirms sector-wide scope', 2)
            return [a, b], [('Sector-wide', 'support', a), ('Sector-wide', 'support', b)], \
                f'An industry data release ({a}) preceded broad {S} repricing, and the sector index moved too ({b}). This supports a sector-wide explanation; it is an association, not proof.'
        nid = add_evidence(run, 'News search', 'Financial news', f'No {S} industry news in window',
                           f'No industry release, regulatory news or peer announcement for {S} appeared before the cutoff.',
                           'No sector catalyst found', 4)
        return [nid], [], f'Peers moved together, but no sector news explains it ({nid}). The shared move remains unexplained.'
    if topic == 'macro':
        cal = has('Macro calendar')
        if cal:
            return [], [], f'No scheduled macro release fell inside the window ({cal[0]}). A macro driver is unlikely, though not excluded.'
        nid = add_evidence(run, 'Macro calendar', 'Economic calendar', 'No scheduled macro release in window',
                           'No scheduled central-bank, inflation or labor release fell inside the alert window.', 'Rules out a scheduled macro catalyst', 45)
        return [nid], [('Macro', 'contradict', nid)], f'No scheduled macro release fell inside the window ({nid}). A macro driver is unlikely, though not excluded.'
    if topic == 'rumor':
        ex = [e['id'] for e in ev if not e['admissible']]
        if not ex:
            return [], [], 'No supplier claim was found in any source before the cutoff.'
        return [], [], f'The supplier claim comes from an anonymous post with no verifiable source or timestamp ({ex[0]}), so it stays excluded. No supplier disclosure was found.'
    a = run['analysis']
    top = next(h for h in a['hypotheses'] if not h.get('rejected'))
    return [], [], f'Based on the evidence so far, the leading explanation is {top["name"].lower()} ({", ".join(top["support"]) or "no direct support"}). Open questions: {"; ".join(a["unresolved"]) or "none"}.'


def reconcile(run, a, effects, prev_top):
    a = copy.deepcopy(a)
    hyps = a['hypotheses']
    gained = set()
    for name, kind, eid in effects:
        h = next(x for x in hyps if x['name'] == name)
        if eid not in h[kind]:
            h[kind].append(eid)
            if kind == 'support':
                gained.add(name)
    for h in hyps:
        if h['name'] in run.get('rejected', {}):
            h['rejected'], h['rejected_reason'] = True, run['rejected'][h['name']]
    score = lambda h: len(h['support']) - len(h['contradict'])
    live = sorted([h for h in hyps if not h.get('rejected')], key=lambda h: (-score(h), h['rank']))
    dead = [h for h in hyps if h.get('rejected')]
    for i, h in enumerate(live + dead, 1):
        h['rank'] = i
    a['hypotheses'] = live + dead
    top = live[0] if live else None
    top_rejected = prev_top in run.get('rejected', {})
    notes = []
    if top is None or score(top) <= 0 or (a['classification'] == 'unresolved' and not gained and not top_rejected):
        if top_rejected or top is None or score(top) <= 0:
            a['driver'], a['classification'], a['confidence'] = 'Unresolved after analyst review', 'unresolved', 'Low'
            notes.append('No remaining explanation has net supporting evidence, so the cause is reported as unresolved.')
    elif top['name'] != prev_top or top['name'] in gained:
        a['driver'], a['classification'] = HYP_DRIVER[top['name']]
        a['confidence'] = 'Low' if top_rejected else ('Medium' if len(top['support']) >= 2 else 'Low')
        notes.append(f'{top["name"]} is now the best-supported explanation ({", ".join(top["support"])}).')
    if top_rejected:
        notes.insert(0, f'The analyst rejected the {prev_top.lower()} explanation ({run["rejected"][prev_top]}).')
    for h in dead:
        item = f'Analyst rejected: {h["name"]}'
        if item not in a['unresolved']:
            a['unresolved'].append(item)
    a['evidence_ids'] = [e['id'] for e in run['evidence'] if e['admissible']]
    if a['classification'] != 'unresolved' or top_rejected:
        a['needs_more_research'] = False   # the analyst's request settled the question (or redirected it)
    if notes:
        a['rationale'] = ' '.join(notes) + ' ' + (a['rationale'] if not top_rejected else '')
        a['rationale'] = a['rationale'].strip()
    return a


def request_scenarios(run):
    task(run, 'portfolio', 'Compare Hold with review-for-rebalancing scenarios, including estimated costs and policy status.',
         ['hold baseline', 'rebalancing scenarios', 'policy flags', 'costs', 'recommendation'],
         {'classification': run['analysis']['classification'], 'fee_bps': run['config']['fee_bps']})
    run['phase'], run['phase_label'] = 'portfolio_requested', 'Decision scenarios requested'


def next_action(run):
    p = run['phase']
    if run.get('gate_pending'):
        return 'Decide on the evidence'
    if p in ('analysis_done', 'reanalysis_done'):
        return 'Replan research' if run['analysis']['needs_more_research'] and run['loops'] < run['max_loops'] else 'Request decision scenarios'
    return {'alerted': 'Dispatch agents', 'planned': 'Run Research Worker', 'research_done': 'Run Portfolio Worker',
            'initial_workers_done': 'Run Analysis Worker', 'replan_sent': 'Run targeted research',
            'followup_done': 'Re-rank explanations', 'portfolio_requested': 'Calculate scenarios',
            'portfolio_done': 'Write advisory', 'directive_received': 'Route analyst request',
            'directive_research_done': 'Re-rank explanations', 'directive_reranked': 'Answer analyst',
            'w_planned': 'Run Research Worker', 'w_research_done': 'Run Portfolio Worker', 'w_risk_done': 'Write watch brief',
            'w_escalated': 'Prepare options', 'w_options_done': 'Write escalated brief',
            'directive_sent': 'Re-rank without rejected hypothesis' if run['directives'] and run['directives'][-1]['kind'] == 'reject' else 'Research analyst request'}.get(p, 'Await reviewer')


def review(run, body):
    if run['status'] != 'awaiting_review':
        raise ValueError('The case is not waiting for review.')
    decision = body.get('decision')
    note = str(body.get('note', '')).strip()[:350]
    watch = run['config'].get('mode') == 'watch'
    labels = {'acknowledged': 'Acknowledged · keep watching' if watch else 'Acknowledged', 'more_investigation': 'More investigation requested',
              'mark_for_approval': 'Action marked for approval', 'escalate': 'Escalated to a full review'}
    if decision == 'escalate':
        if not watch or run['report'].get('escalated'):
            raise ValueError('Only an un-escalated watch brief can be escalated.')
        entry = {'decision': decision, 'decision_label': labels[decision], 'note': note, 'at': now(), 'trade_executed': False}
        run['reviews'].append(entry)
        message(run, 'human_reviewer', 'orchestrator', 'Reviewer decision: ' + labels[decision], {'decision': decision, 'note': note, 'trade_executed': False}, 'FINAL', 'decision')
        record(run, 'human', 'Analyst escalated the watch', note or 'Asked for pre-emptive options.', 'review')
        task(run, 'portfolio', f'Prepare pre-emptive options for {run["config"]["primary"]} ahead of the decision date: hold, or reduce by half.',
             ['scenarios', 'costs', 'trade-offs'], {'ticker': run['config']['primary'], 'fee_bps': run['config']['fee_bps']})
        run['report'] = None
        run['phase'], run['phase_label'], run['status'], run['case_status'] = 'w_escalated', 'Escalated by the analyst', 'active', 'Escalated'
        run['version'] += 1
        return
    if decision not in labels:
        raise ValueError('Unknown review decision.')
    entry = {'decision': decision, 'decision_label': labels[decision], 'note': note, 'at': now(), 'trade_executed': False}
    if decision == 'mark_for_approval':
        sid = body.get('scenario')
        sc = next((s for s in run['report']['scenarios'] if s['id'] == sid and s['id'] != 'hold'), None)
        if not sc:
            raise ValueError('Choose a rebalancing scenario to mark for approval.')
        entry['scenario'] = sc['name']
    if decision == 'more_investigation' and run['loops'] >= run['max_loops']:
        raise ValueError('The research budget (3 passes) is used. Acknowledge or mark an action instead.')
    # The human's decision goes back to the Orchestrator as a message, so the loop is visible in the audit trail.
    message(run, 'human_reviewer', 'orchestrator', 'Reviewer decision: ' + labels[decision],
            {'decision': decision, 'note': note, 'scenario': entry.get('scenario'), 'trade_executed': False}, 'FINAL', 'decision')
    if decision == 'more_investigation':
        run['reviews'].append(entry)
        run['reviewer_question'] = note or 'Re-check for any source published before the cutoff that changes the explanation.'
        run['analysis']['needs_more_research'] = True
        run['report'] = None
        run['phase'], run['phase_label'], run['status'], run['case_status'] = 'reanalysis_done', 'Reviewer requested more investigation', 'active', 'Investigating'
        record(run, 'human', 'Reviewer requested more investigation', note or 'No note.', 'review')
    else:
        run['reviews'].append(entry)
        run['human_review'] = entry
        run['phase'], run['phase_label'], run['status'] = 'reviewed', labels[decision], 'reviewed'
        run['case_status'] = 'Reviewed · ' + labels[decision].lower()
        record(run, 'human', labels[decision], (f'{entry.get("scenario")} · ' if entry.get('scenario') else '') + (note or 'No note.') + ' No trade executed.', 'review')
    run['version'] += 1


# ---------------------------------------------------------------- API
def public_case():
    run = STORE['run']
    if run is None:
        return None
    r = {k: v for k, v in run.items() if k not in ('event_dt', 'reviewer_question')}
    r = copy.deepcopy(r)
    r['next_action'] = next_action(run)
    r['can_advance'] = run['status'] == 'active' and not run.get('gate_pending')
    r['can_direct'], r['direct_reason'] = direct_status(run)
    return r


def state():
    return {'case': public_case(), 'portfolio': dashboard(), 'history': STORE['history'],
            'connections': connections(), 'rules': {'price_pct': PRICE_RULE, 'pnl_drop_pct': PNL_RULE},
            'server_time': now()}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, format, *args):
        pass

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def json_response(self, payload, status=200):
        raw = json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        url = urlparse(self.path)
        path = url.path
        if path == '/api/state':
            with LOCK:
                self.json_response(state())
        elif path == '/api/holding':
            t = (url.query.split('ticker=')[-1] if 'ticker=' in url.query else '').upper()[:8]
            with LOCK:
                if t not in HBY:
                    self.json_response({'error': 'Unknown holding'}, 404)
                else:
                    self.json_response(holding_detail(t))
        elif path == '/api/export':
            with LOCK:
                run = public_case()
                if not run:
                    self.json_response({'error': 'No active case'}, 404)
                    return
                raw = json.dumps(run, ensure_ascii=False, indent=2).encode('utf-8')
                self.send_response(200)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Disposition', f'attachment; filename="{run["id"]}-audit.json"')
                self.send_header('Content-Length', str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
        elif path == '/health':
            self.json_response({'status': 'ok'})
        else:
            return super().do_GET()

    def do_POST(self):
        path = urlparse(self.path).path
        if path not in ('/api/trigger', '/api/advance', '/api/reset', '/api/evidence', '/api/review', '/api/direct', '/api/gate'):
            self.json_response({'error': 'Unknown action'}, 404)
            return
        try:
            size = int(self.headers.get('Content-Length', 0))
            if size > 16 * 1024:
                raise ValueError('Request too large')
            body = json.loads(self.rfile.read(size).decode('utf-8') or '{}')
            if not isinstance(body, dict):
                raise ValueError('JSON object expected')
            with LOCK:
                run = STORE['run']
                if path == '/api/trigger':
                    trigger(body)
                elif path == '/api/reset':
                    if run:
                        archive(run)
                    STORE['run'] = None
                    STORE['prices'] = {h['ticker']: h['price'] for h in HOLDINGS}
                    STORE['bench_move'] = 0.0
                elif run is None:
                    raise ValueError('No open case.')
                elif path == '/api/advance':
                    if run['status'] != 'active':
                        raise ValueError('The case is with the reviewer.')
                    if run.get('gate_pending'):
                        raise ValueError('The Orchestrator is waiting for the evidence decision.')
                    phase_step(run)
                elif path == '/api/evidence':
                    choice = body.get('signal')
                    if choice not in ('sector', 'company', 'unclear'):
                        raise ValueError('Evidence branch must be sector, company or unclear.')
                    if run['status'] != 'active':
                        raise ValueError('The investigation is finalized.')
                    if run['phase'] in ('alerted', 'planned'):
                        run['config']['initial_signal'] = choice
                        run['followup_signal'] = 'unclear' if choice == 'unclear' else 'sector'
                        record(run, 'presenter', 'Evidence branch set', f'First-pass research will follow the {choice} branch.', 'intervention')
                    elif run['phase'] in ('analysis_done', 'replan_sent', 'reanalysis_done'):
                        if choice == 'company':
                            raise ValueError('Company disclosure can only be chosen before first-pass research.')
                        run['followup_signal'] = choice
                        record(run, 'presenter', 'Follow-up branch set', f'Targeted research will follow the {choice} branch.', 'intervention')
                    else:
                        raise ValueError('Evidence can only be changed before or during research.')
                    run['version'] += 1
                elif path == '/api/review':
                    review(run, body)
                elif path == '/api/direct':
                    direct(run, body)
                elif path == '/api/gate':
                    gate_decide(run, body)
                self.json_response(state())
        except (ValueError, KeyError) as exc:
            self.json_response({'error': str(exc)}, 400)
        except Exception as exc:
            self.json_response({'error': 'Unexpected server error: ' + str(exc)}, 500)


def main():
    parser = argparse.ArgumentParser(description='Northstar portfolio monitoring')
    parser.add_argument('--port', type=int, default=8765)
    parser.add_argument('--no-browser', action='store_true')
    args = parser.parse_args()
    httpd = ThreadingHTTPServer(('127.0.0.1', args.port), Handler)
    url = f'http://localhost:{args.port}'
    print('\n  NORTHSTAR  —  Portfolio monitoring')
    print(f'  Demo stage (side by side): {url}/demo.html')
    print(f'  Analyst dashboard:  {url}')
    print(f'  Agent control room: {url}/?view=control  (presenter)')
    print('  Data mode: local replay (see Control Room → Data connections). No trading.')
    print('  Press Ctrl+C to stop.\n')
    if not args.no_browser:
        threading.Timer(.7, lambda: webbrowser.open(url + '/demo.html')).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == '__main__':
    main()
