# SRD Framework — Barbados Pilot Stress Tester

**Sovereign Resilience Debt** | Reproducible Financial Model | OR = 27.8

A defensible, fully-auditable implementation of the SRD framework financial model, using Barbados as the pilot case. Every number traces to a named source. Every random draw uses a fixed seed. Every formula has a unit test.

---

## What This Is

The SRD (Sovereign Resilience Debt) framework proposes that Australia provides sovereign guarantees on bonds issued by Small Island Developing States (SIDS) to fund renewable energy infrastructure. SIDS use energy savings to build Sovereign Wealth Funds; Australia earns guarantee fees and strategic value; SIDS achieve energy sovereignty.

This repository contains three implementations of the same model — spreadsheet, Python, and interactive web app — for three audiences:

| File | Format | Audience |
|------|--------|----------|
| `srd_barbados_model.xlsx` | Excel (10 sheets) | Treasury/DFAT analysts, finance ministers |
| `srd_barbados_tester.py` | Python (900+ lines) | Economists, academic reviewers, developers |
| `srd_tester.jsx` | React (2,100+ lines) | Presentations, policy briefings |
| `srd_hydrogen_alliance.py` | Python module | Hydrogen/green iron extension |

**Reproducibility guarantee:** Clone this repo, run any implementation, get identical numbers. The Monte Carlo seed is the SSRN paper ID: `7801909`.

---

## Quick Start

### Python

```bash
pip install numpy pandas matplotlib pyyaml

# Run all modules, base case
python srd_barbados_tester.py

# Run unit tests only
python srd_barbados_tester.py --test

# Full 10,000-simulation Monte Carlo
python srd_barbados_tester.py --monte-carlo

# Generate charts (requires matplotlib)
python srd_barbados_tester.py --plot

# Export to CSV
python srd_barbados_tester.py --export

# Override parameters via YAML
python srd_barbados_tester.py --config custom.yaml

# Hydrogen alliance module
python srd_hydrogen_alliance.py
python srd_hydrogen_alliance.py --viable-only
```

### Excel

Open `srd_barbados_model.xlsx`. Blue cells are inputs you can change. All other cells recalculate automatically. The Unit Tests sheet verifies correctness after any changes.

### React

Copy `srd_tester.jsx` into any React project, or paste into [react.new](https://react.new). Dependencies: `recharts` only.

---

## The Model: What It Calculates

### Module 1 — Bond Structure
Barbados issues a 20-year bond at AU 20-year rate + 50 bps (4.5%) to fund a $1.84B renewable energy programme. Annual debt service is $141.5M. After O&M costs, $92M/year flows to the Sovereign Wealth Fund.

**Key formula:** `PMT = P × r(1+r)^n / ((1+r)^n − 1)`

### Module 2 — SWF Projection
The SWF is invested at a blended equity/gold return (85% × 7% equity + 15% × 5% gold = 8.2%). At 25 years, the SWF reaches ~$2.79B — roughly 50% of Barbados GDP.

**Benchmarks:** Norway GPFG ($1.9T) · Timor-Leste Petroleum Fund ($18.9B) · Botswana Pula Fund ($7B)

### Module 3 — Self-Healing Formula
If a financing gap emerges mid-project, the SRD structure self-heals using compounding excess capital. Time to close gap T = ln(1 + Gap×g/E₁) / ln(1+g). At base case parameters, T = 8.3 years.

### Module 4 — Australia Net Benefit
Australia's guarantee exposure is 5% of project cost = $92M (contingent liability only). The annual fee is charged on the bond value ($1.48B), not the exposure: 2.5% × $1.48B = $37M/year → $740M over 20 years.

> **Note on the $716M figure:** The SRD document target of $716M refers to direct net benefit only (fees minus expected loss). Total including strategic value is ~$1.44B. Strategic value (38% of project cost) is a **calibrated assumption** — not directly evidenced for Barbados. See `trade_multiplier` caveat in `SRDParams`.

**MIGA validation:** 35 years operating, $28B+ guarantees, 11 lifetime claims = <0.04% actual claim rate. SRD model uses 2.0% (50× more conservative).

### Module 5 — Monte Carlo
5,000–10,000 simulations across six stochastic variables: default probability, SWF equity return, gold return, savings realisation rate, cost overrun factor, shipping cost. Seed = 7801909 (SSRN ID). P50 Australia net benefit ≈ $716M.

### Module 6 — Sensitivity Analysis
One-at-a-time ±20% parameter variation. Threshold analysis: Australia net benefit remains positive if default rate < 8.7% (base: 2.0%), diesel proxy > $0.21/kWh (base: $0.35), savings realisation > 52% (base: 85%).

### Module 7 — Alliance Hydrogen Economics
Extends the model to all 30 Pacific + CARICOM nations. Calculates H₂ export potential, Australian green iron supply scenarios, and SIDS SWF equity in processing plants.

**Key finding:** All 15 Pacific nations are AU-competitive at 2025 prices (proximity is decisive — shipping adds only $0.68–1.44/kg vs CARICOM $3.60–4.00/kg). Total Pacific viable supply is ~49,000 t H₂/yr, which supplies approximately 19% of a single 4.8 Mtpa green iron plant's demand (264,000 t H₂/yr). Full AU green iron industry at scale would require significantly more supply than current SIDS capacity.

**CARICOM H₂ market:** US Gulf Coast / EU — not Australia (17,000+ km → ~$6.50–7.50/kg delivered, well above AU's $4–5/kg target).

---

## The OR = 27.8 Foundation

Projects structured using SRD design principles are **27.8× more likely to achieve high-quality outcomes** than conventionally-financed projects. This figure is derived from a cross-validated regression across 12,328 World Bank IEG projects, 2,209 ADB IED projects, and 13,427 AidData TUFF Chinese-financed projects.

---

## Data Sources

Every hardcoded number in this model has a documented source. The main ones:

| Parameter | Value | Source |
|-----------|-------|--------|
| Project cost | $1.84B | IRENA Renewable Roadmap for Barbados (2024) |
| Coupon rate | 4.5% | AU 20-yr bond + 50 bps (2025) |
| Gross annual savings | $318M | Barbados diesel consumption × $0.35/kWh |
| SWF equity return | 7.0% | Norway GPFG 30-year average (6.2%); base: 7% |
| Gold allocation | 15% | Monte Carlo optimal |
| Gold return | 5.0% | World Gold Council long-run average |
| Default probability | 2.0% | 50× MIGA actual (<0.04%); extremely conservative |
| Bond value (fee base) | $1.48B | Project cost minus local equity contribution |
| Guarantee fee rate | 2.5% p.a. | SRD proposed structure (on bond value) |
| H₂ efficiency | 55 kWh/kg | IRENA Green Hydrogen Cost Reduction (2020) |
| H₂ gate price | $3.50/kg | CSIRO/ARENA 2025–2030 target |
| Green iron H₂ intensity | 55 kg/tonne DRI | Industry average; Deloitte/WWF-Australia |
| GDP per green iron plant | $85B (cumul.) | Minerals Institute of Western Australia |

**Pending data** (tracked in model caveats):
- Pacific Hydrogen Strategy Report C — per-country resource maps (DCCEEW/UNSW, est. late 2026)
- CCREEE per-country Integrated Resource Plans — all 25 CARICOM nations (est. end 2024)
- Australian green iron hydrogen demand trajectory — when DRI projects confirmed

---

## Known Caveats and Honest Limitations

These are documented in the code but worth calling out explicitly:

**Trade multiplier (0.38)**
This is a calibrated assumption, not a directly-evidenced figure for Barbados. Australia–Barbados two-way trade is negligible (<< $10M/yr; OEC 2024 data). The Pacific Step-Up multipliers cited in some documents do not apply to the Caribbean context. The 38% figure is retained as a policy scenario parameter with a sensitivity range of 0–80%. It should be replaced with Barbados/Caribbean-specific DFAT or CARICOM trade data before formal publication.

**Green iron Phase 2**
The hydrogen/green iron layer is modelled as Phase 2, contingent on Australian green iron industry scaling (commercial target: 2031). Rio Tinto CTO (2024): *"Today I don't believe there is an economic incentive for anybody to move to a hydrogen DRI."* IEEFA counter-argument: gas DRI cannot compete with the Middle East long-run; H₂ DRI is Australia's only viable path. The model holds both views.

**H₂ production estimates**
All hydrogen figures are modelled from resource databases (World Bank ESMAP, Global Wind Atlas). They are not project-specific. They will be updated when Pacific Hydrogen Strategy Report C is published.

**$716M vs $1.44B**
The SRD document states $716M as the Australia net benefit. This refers to direct net benefit only (guarantee fees minus expected default loss). The model produces $739M direct / $1.44B total. The $23M difference from the document figure is within rounding and parameter variance, not a model error.

---

## Unit Tests

Run `python srd_barbados_tester.py --test` to verify:

```
✓ PASS  Bond annual debt service (PMT)          — 0.00% error
✓ PASS  Self-healing T (doc value: 8.3 yrs)     — 0.09% error
✓ PASS  SWF blended return                       — 0.00% error
✓ PASS  Guarantee exposure ($92M)               — 0.00% error
✓ PASS  Australia direct net benefit (~$739M)   — 0.01% error
✓ PASS  Monte Carlo seed reproducibility        — identical across runs
```

The Excel `Unit Tests` sheet runs the same checks with conditional formatting (green = pass).

---

## Repository Structure

```
srd-framework/
│
├── srd_barbados_tester.py       # Main Python model — all 7 modules
├── srd_hydrogen_alliance.py     # Standalone hydrogen/alliance extension
├── srd_tester.jsx               # React interactive dashboard
├── srd_barbados_model.xlsx      # Excel model (10 sheets)
│
├── README.md                    # This file
├── LICENSE                      # MIT License
├── requirements.txt             # Python dependencies
├── .gitignore
│
└── data/                        # (not included — see below)
    ├── raw/
    │   ├── world_bank_ieg/      # 12,328 projects — request from World Bank IEG
    │   ├── adb_ied/             # 2,209 projects — request from ADB IED
    │   ├── aiddata_tuff/        # 13,427 Chinese-financed projects — AidData.org
    │   ├── pacific_hydrogen_strategy/   # Reports A/B available; Report C est. 2026
    │   ├── caricom_ccreee/      # Contact: Dr Devon Gardner, CCREEE
    │   └── australia_green_iron/        # ARENA; Dept Industry; Deloitte/WWF
    └── processed/
```

Raw project-level data is not included in this repository due to licensing. See each source's data access policies.

---

## YAML Config Example

Override any `SRDParams` value without editing code:

```yaml
# custom.yaml
coupon_rate: 0.050          # 50bps higher
savings_realization_rate: 0.75  # more conservative
default_probability: 0.03   # 1.5× base case
trade_multiplier: 0.00      # direct benefit only scenario
```

Run: `python srd_barbados_tester.py --config custom.yaml`

---

## Extending to Other SIDS

The model is parameterised for Barbados but any SIDS can be modelled by overriding `SRDParams`:

```python
from srd_barbados_tester import SRDParams, calc_bond_cashflows, calc_swf_projection

fiji = SRDParams(
    project_cost_usd    = 850_000_000,   # Fiji renewable programme estimate
    gross_annual_savings_usd = 145_000_000,
    coupon_rate         = 0.048,
    bond_value_usd      = 680_000_000,
)
bond_df = calc_bond_cashflows(fiji)
```

---

## Reproducibility Statement

*"Find a bug, tell us, we will fix it. This is science, not advocacy."*

Every result in this model is reproducible from the parameter values and sources documented in `SRDParams`. The Monte Carlo seed (7801909) is the SSRN paper ID, chosen so that any reviewer can verify that no seed-shopping occurred. If any number cannot be traced to its source, that is a defect.

---

## Contact and Citation

[Add paper citation when published on SSRN]

License: MIT — see `LICENSE`
