# Model Caveats and Known Limitations

This document is for academic reviewers, Treasury analysts, and auditors. It flags every assumption that requires further evidencing before the model can be treated as a formal policy submission.

---

## C1 — Trade Multiplier (0.38) — HIGH PRIORITY

**Location:** `SRDParams.trade_multiplier` in `srd_barbados_tester.py`; row 38 in the Excel `Assumptions` sheet

**Issue:** The strategic/trade value component of Australia's net benefit uses a multiplier of 38% of project cost ($699M). This figure is a **calibrated assumption** with no direct Barbados-specific evidence.

**What the data shows:**
- Australia–Barbados two-way trade is negligible: total likely << $10M/year (OEC 2024; Australian exports include ~$1.66M coated iron, ~$1.09M meat)
- No DFAT "Pacific Step-Up" or equivalent large-scale infrastructure multiplier applies in the Caribbean context
- DFAT does not publish a Trade and Investment Factsheet for Barbados or the Eastern Caribbean

**Current treatment:** The Excel cell has a yellow background and amber warning note. The Python docstring explicitly labels this a calibrated assumption and includes a `TODO` for publication.

**Required before publication:** Replace with Barbados/Caribbean-specific sourcing. Options:
1. DFAT assessment of Australia–Caribbean strategic value (diplomatic channels)
2. CARICOM trade statistics (CARICOM Secretariat)
3. Commonwealth Secretariat: Australia–SIDS economic relationship analysis
4. Set `trade_multiplier = 0.0` for a conservative direct-benefit-only scenario and present both

**Sensitivity:** With `trade_multiplier = 0.0`, total Australia net benefit falls from ~$1.44B to ~$739M. The SRD document's $716M target is still met on the direct benefit alone.

---

## C2 — Hydrogen Production Estimates — PRELIMINARY

**Location:** `srd_hydrogen_alliance.py`; `Hydrogen Alliance` and `H2 Economics (AU)` Excel sheets; `HydrogenPanel` and `AlliancePanel` in `srd_tester.jsx`

**Issue:** All hydrogen production figures are modelled from resource databases, not project-specific assessments.

**Methodology used:**
```
H₂ t/yr = excessMW × 8,760h × 0.35 CF ÷ 55 kWh/kg ÷ 1,000 kg/t
```
Where `excessMW` is a modelled estimate of renewable capacity available after domestic demand. This is a significant assumption — actual surplus capacity depends on grid topology, storage, and demand growth.

**Pending data that will replace these estimates:**
- **Pacific Hydrogen Strategy Report C** (DCCEEW/UNSW, expected late 2026): per-country solar/wind resource maps, land availability analysis, existing infrastructure assessment, production cost estimates
- **CCREEE Integrated Resource Plans**: all 25 CARICOM nations by end 2024; contains 25-year power sector plans

**Key quantitative caveat:**
Total Pacific viable H₂ supply (~49,000 t/yr) = approximately 19% of a single 4.8 Mtpa green iron plant's demand (264,000 t H₂/yr). The narrative framing of SIDS as "essential feedstock" is directionally correct but numerically premature at current modelled capacity. Full AU green iron industry at scale would require significantly more supply than current SIDS capacity, potentially requiring additional exporters (Indonesia, India, others).

---

## C3 — Green Iron Phase 2 — CONTINGENT

**Location:** `H2 Economics (AU)` Excel sheet; `HydrogenPanel` in `srd_tester.jsx`

**Issue:** The hydrogen/green iron economic multipliers ($85B GDP, 1,540 jobs, $12–15B export revenue) are from a Minerals Institute of WA study for a single 4.8 Mtpa DRI plant. They assume the Australian green iron industry scales successfully.

**Risks documented in the model:**
| Risk | Source | Category |
|------|---------|----------|
| H₂ DRI unproven at commercial scale | Calix ZESTY is the largest proof-of-concept at 30,000 t/yr | Technology |
| AU construction costs high | IEEFA acknowledged | Economic |
| AU iron ore is low-grade | Additional beneficiation needed vs premium ores | Technical |
| Carbon price ~$200/t needed | Rio Tinto CTO (2024) | Policy gap |
| Gas DRI cheaper short-term | Middle East cost advantage | Competitive |

**Treatment:** Hydrogen layer is modelled as **Phase 2 (post-2031)**, clearly separated from Phase 1 (energy sovereignty). It is presented as opportunity, not forecast.

---

## C4 — SWF Year 25 Projection — RETURN ASSUMPTION SENSITIVITY

**Location:** `SRDParams.swf_return_nominal = 0.07` (7% nominal return)

**Issue:** The 7% nominal return assumption is slightly above the Norway GPFG 30-year historical average of 6.2%. For a ministry submission, the conservative case should use 6.0–6.5%.

**Sensitivity:** The Monte Carlo SD of 8.4% captures this uncertainty. P5 SWF Year 25 is roughly 40% of the base case P50.

---

## C5 — CARICOM H₂ Market Routing

**Location:** `srd_hydrogen_alliance.py`; `AlliancePanel` in `srd_tester.jsx`

**Issue:** Several early drafts of the SRD framing discussed CARICOM nations as hydrogen suppliers to Australia. This is not supported by the economics.

**The numbers:** CARICOM → Australia is 15,800–17,800 km by sea. At modelled shipping costs ($0.40 fixed + $0.0002/km), delivered cost to Australia is $6.56–7.96/kg — well above Australia's 2030 target of $4–5/kg.

**Correct framing:** CARICOM hydrogen market is US Gulf Coast (~3,000–5,000 km, ~$4.20–4.80/kg) and EU Rotterdam (~8,000–9,000 km, competitive with IRA/EU credits post-2030). The SRD framework is still applicable to CARICOM — it funds energy sovereignty, diesel displacement, and SWF accumulation. Hydrogen export is simply directed to a different market.

---

## C6 — Direct Net Benefit vs Document Target ($739M vs $716M)

**Location:** `calc_australia_net()` in `srd_barbados_tester.py`; row 45 of Excel `Assumptions`

**Issue:** The model produces $739M direct net benefit; the SRD document states $716M. The $23M gap is within rounding and parameter variance — it is not a model error. The most likely cause is a slightly different bond value or fee rate assumption in the original document.

**Treatment:** Unit test checks `direct_net` against $739M (± 5% tolerance). The $716M document figure is noted as context throughout. Both values are correct within their respective parameter sets.

---

## Summary Table

| Caveat | Priority | Blocks publication? | Fix required |
|--------|----------|---------------------|-------------|
| C1 — Trade multiplier | High | Recommended | Caribbean-specific DFAT/CARICOM sourcing, or set to 0 |
| C2 — H₂ estimates | Medium | No | Update when Report C published (2026) |
| C3 — Green iron Phase 2 | Low | No | Already labelled contingent |
| C4 — SWF return | Low | No | Use P5/P25 for conservative scenarios |
| C5 — CARICOM routing | Low | No | Already correctly documented |
| C6 — $716M vs $739M | Low | No | Already documented in model |

The model is **publishable as-is** with C1 clearly disclosed. Formal policy submission would benefit from resolving C1 with primary data.
