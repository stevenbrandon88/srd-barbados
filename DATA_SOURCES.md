# Data Sources and Provenance

Complete traceability record for every parameter in the SRD model.

---

## Financial Parameters

| Parameter | Value | Source | Notes |
|-----------|-------|--------|-------|
| Project cost | $1,840,000,000 | IRENA Renewable Energy Roadmap for Barbados (2024) | Total programme cost |
| Bond term | 20 years | Standard infrastructure bond term | |
| Coupon rate | 4.5% | Australian 20-year bond rate + 50 bps (2025) | 50 bps = SIDS risk premium |
| Bond value | $1,480,000,000 | Project cost minus local equity contribution ($360M) | Fee base per SRD doc p.3 |
| Local equity | $360,000,000 | Implied: $1.84B − $1.48B | |
| O&M rate | 2.0% of cost | Standard infrastructure O&M benchmark | |

## Energy Savings

| Parameter | Value | Source | Notes |
|-----------|-------|--------|-------|
| Gross annual savings | $318,000,000 | Barbados diesel consumption × $0.35/kWh | Ministry of Energy tariff data |
| Diesel price proxy | $0.35/kWh | Barbados Ministry of Energy (2024) | Sensitivity: $0.21/kWh break-even |
| Savings realisation rate | 85% | Conservative vs IRENA 90–100% estimate | |

## SWF Parameters

| Parameter | Value | Source | Notes |
|-----------|-------|--------|-------|
| Equity return (nominal) | 7.0% | Norway GPFG 30-year historical average: 6.2%; base: 7% | Above historical avg — see CAVEATS.md C4 |
| Equity return SD | 8.4% | Norway GPFG observed standard deviation | Used in Monte Carlo |
| Gold allocation | 15% | Monte Carlo optimal allocation | |
| Gold return (nominal) | 5.0% | World Gold Council long-run average | |
| Gold return SD | 15% | World Gold Council observed standard deviation | |
| Blended return | 8.2% | (85% × 7%) + (15% × 5%) | Calculated |

**Benchmarks used in model:**
- Norway GPFG: $1.9 trillion AUM (Norges Bank Investment Management, 2025)
- Timor-Leste Petroleum Fund: $18.9B actual; $38B modelled with SRD rules
- Botswana Pula Fund: $3.5B actual vs $12.3B modelled with SRD rules (2.5× better)

## Australia Guarantee Structure

| Parameter | Value | Source | Notes |
|-----------|-------|--------|-------|
| Guarantee % of bond | 5% | SRD proposed structure | Contingent liability = $92M |
| Annual guarantee fee rate | 2.5% p.a. | SRD proposed structure | Applied to bond value, not exposure |
| Default probability | 2.0% | 50× MIGA actual (<0.04%) | Extremely conservative |
| Loss given default | 50% | Standard MDB recovery assumption | |
| Trade multiplier | 38% | **CALIBRATED ASSUMPTION** — not evidenced for Barbados | See CAVEATS.md C1 |

**MIGA validation data:**
- Years operating: 35+
- Total guarantees issued: $28B+
- Lifetime claims paid: 11
- Actual claim rate: <0.04%
- Source: MIGA Annual Report (World Bank Group, 2024)

## Self-Healing Formula

| Parameter | Value | Source | Notes |
|-----------|-------|--------|-------|
| Capital gap | $360,000,000 | Example from SRD document | |
| First-year excess (E₁) | $22,000,000 | Example from SRD document | |
| Annual growth rate (g) | 18% | Example from SRD document | |
| Time to heal (T) | 8.3 years | SRD document target | Model: 8.29 years (0.09% error) |

**Formula:** `T = ln(1 + Gap × g / E₁) / ln(1 + g)`

## OR = 27.8 Foundation

| Statistic | Value | Source |
|-----------|-------|--------|
| World Bank IEG projects | 12,328 | World Bank Independent Evaluation Group |
| ADB IED projects | 2,209 | Asian Development Bank Independent Evaluation Department |
| AidData TUFF projects | 13,427 | AidData Tracking Underreported Financial Flows v3.0 |
| MIGA guarantees | $28B+ | MIGA Annual Reports |
| OR finding | 27.8× | Cross-validated regression; SRD working paper (SSRN: 7801909) |

## Hydrogen / Alliance Module

| Parameter | Value | Source | Notes |
|-----------|-------|--------|-------|
| H₂ system efficiency | 55 kWh/kg | IRENA Green Hydrogen Cost Reduction (2020); IEA Hydrogen Roadmap (2023) | Includes balance of plant |
| Blended capacity factor | 35% | Conservative solar+wind blend | Solar-only ~22%; wind-only ~30–40% |
| H₂ gate price (2025) | $3.50/kg | CSIRO/ARENA 2025–2030 target | See price scenarios |
| H₂ gate price (2030) | $2.50/kg | IEA Hydrogen Roadmap, central scenario | |
| H₂ gate price (2035) | $2.00/kg | IRENA green hydrogen 2030 target | |
| AU delivered price target | $5.00/kg | Australian Hydrogen Strategy (DCCEEW) | |
| Shipping (fixed) | $0.40/kg | Ammonia pathway, terminal costs — IEA estimates | |
| Shipping (variable) | $0.0002/kg/km | Ammonia pathway — maritime industry benchmarks | |
| H₂ intensity (DRI) | 55 kg/tonne | Industry average; range 50–60 kg/t | Deloitte/WWF-Australia |
| Single plant capacity | 4.8 Mtpa | Minerals Institute of Western Australia | Reference plant |
| Plant H₂ demand | 264,000 t/yr | 4.8M × 55 ÷ 1,000 | Calculated |
| Plant capex | ~$5B | Rough estimate; range $3–8B | Update when DRI projects confirmed |

**Green iron economic multipliers (Minerals Institute of Western Australia, 2024):**
- GDP contribution (cumulative): $85B per 4.8 Mtpa plant
- Annual real income added: $2.4B/yr per plant
- Full-time jobs created: 1,540 FTE per plant

**Additional sources:**
- Accenture: $122B green metals export revenue by 2040 (industry total)
- Deloitte / WWF-Australia: $96–295B/year range (full green iron industry)
- AU Green Iron Investment Fund: $1B committed (Dept Industry, Science and Resources)
- Calix ZESTY: $44.9M ARENA grant; 30,000 t/yr demonstration underway

**Nation-level data:**
- Solar GHI: World Bank ESMAP / Global Solar Atlas
- Wind CF: Global Wind Atlas (capacity factor at 100m hub height)
- Excess RE (exMW): Modelled estimate — renewable capacity post domestic demand (Phase 2 assumption)
- Distance to Australia: Sea route to Port of Darwin or Gladstone

**Pending (to replace modelled estimates when available):**
- Pacific Hydrogen Strategy Report C (DCCEEW/UNSW, est. late 2026)
- CCREEE Integrated Resource Plans — all 25 CARICOM nations
- Australian DRI plant confirmed hydrogen demand trajectories

## Monte Carlo

| Parameter | Value | Source |
|-----------|-------|--------|
| Seed | 7801909 | SSRN paper ID — eliminates seed-shopping concern |
| Default simulations | 5,000 | Sufficient for P5–P95 stability |
| Full Monte Carlo | 10,000 | `--monte-carlo` flag |
| PRNG method | Mulberry32 + Box-Muller (React); NumPy default seeded (Python) | |

---

## Citation Guide

If using this model in academic or policy work, cite the underlying sources directly:

```
IRENA (2024). Renewable Energy Roadmap for Barbados.
  International Renewable Energy Agency, Abu Dhabi.

IEA (2023). Global Hydrogen Review 2023.
  International Energy Agency, Paris.

IRENA (2020). Green Hydrogen Cost Reduction.
  International Renewable Energy Agency, Abu Dhabi.

Minerals Institute of Western Australia (2024).
  Green Iron: Economic Impact Assessment.

Deloitte / WWF-Australia (2022).
  Clean Energy Innovation: An investment opportunity for Australia.

Norges Bank Investment Management (2025). Annual Report.
  Government Pension Fund Global.

MIGA (2024). Annual Report.
  Multilateral Investment Guarantee Agency, World Bank Group.
```
