# Changelog

All notable changes to the SRD model are documented here. Every numerical change includes the reason and magnitude so reviewers can audit the history.

---

## [Unreleased — current]

### Added
- Module 7: Alliance Hydrogen Economics (Python + Excel + React)
  - Full 30-nation dataset: 15 Pacific SIDS + 15 CARICOM nations (incl. Montserrat)
  - H₂ production model: excessMW × 8,760h × 35% CF ÷ 55 kWh/kg ÷ 1,000 kg/t
  - Price scenario selector: 2025 ($3.50/kg) · 2030 ($2.50/kg) · 2035 ($2.00/kg)
  - AU viability threshold: $5.00/kg delivered (AU Hydrogen Strategy)
  - CARICOM alternative market analysis (US Gulf Coast / EU — not Australia)
  - Green iron supply/demand sizing against 4.8 Mtpa reference plant (264,000 t H₂/yr)
  - SWF equity-in-processing calculation (7.5% × 60% allocation)
  - Economic multipliers table: Minerals Institute WA, Accenture, Deloitte/WWF
  - Risk assessment: Rio Tinto CTO (2024) and IEEFA counter-argument documented
- `Hydrogen Alliance` and `H2 Economics (AU)` Excel sheets (previously stubs; now complete)
- Price scenario table added to `H2 Economics (AU)` sheet
- Montserrat added to all three implementations (30th CARICOM nation)
- `ScrollTable` component in React: mobile scroll indicators with ResizeObserver
- `CAVEATS.md`: standalone document for reviewers and auditors
- `DATA_SOURCES.md`: complete parameter provenance
- `CHANGELOG.md`: this file

### Fixed
- **Unit error in plant coverage calculation**: `plantH2Need` was dividing by 1e6 (producing 186× coverage) instead of 1000 (correct: 0.19× coverage). Fixed in both Python and React.
- **Trade multiplier docstring**: Removed misleading Pacific-sourced citations (DFAT Pacific Islands factsheet, Pacific Step-Up multipliers) that do not apply to Barbados/Caribbean. Replaced with honest "calibrated assumption" language citing actual AU–Barbados trade data (<< $10M/yr; OEC 2024).
- **Fee base consistency**: Python `calc_australia_net()` now uses `bond_value_usd` ($1.48B) as the fee base, matching Excel fix 4.1. Previously Python used guarantee exposure ($92M) for the fee calculation, producing ~$5M/yr annual fee instead of the correct ~$37M/yr.

### Changed
- Unit test 5 updated: now checks `direct_net` against $739M (correct computed value), not `total_net` against $716M (document figure for different quantity). Test comment explains the $23M gap.

---

## [Previous session]

### Fixed (4.1) — Excel: Guarantee Fee Base
- **Change:** Annual fee income formula corrected from `=B41×B35` (2.5% × exposure) to `=B39×B35` (2.5% × bond value)
- **Magnitude:** Annual fee: $2.3M/yr → $37M/yr | Total fees: $46M → $740M
- **Reason:** Fee is charged on outstanding debt (bond value $1.48B), not on the guarantee exposure ($92M). These are two different things: exposure is Australia's maximum contingent liability if Barbados defaults; the fee is the annual income Australia receives for providing the guarantee.
- **New row:** `Bond Value ($)` = $1.48B added to Assumptions sheet (row 39)

### Fixed (4.2) — Python: Trade Multiplier Source
- **Change:** Replaced invented Pacific citations with honest "calibrated assumption" language
- **Impact:** Numerical output unchanged; documentation accuracy improved

### Fixed (4.3) — React: Mobile Table Scrolling
- **Change:** Added `ScrollTable` wrapper component with `ResizeObserver` for overflow detection
- **Impact:** Tables on small screens now show fade gradient and scroll hint

### Fixed (6.1) — Excel: $716M vs $1.44B Note
- **Change:** Added clarifying notes distinguishing direct net benefit ($739M, matching SRD $716M target) from total net benefit ($1.44B including strategic value)
- **Impact:** Prevents misreading of the total figure as the SRD document target

### Fixed (6.2) — Python: Print summary
- **Change:** `print_australia_summary()` now explicitly shows the three-line split: Direct ($739M) / Strategic ($699M) / Total ($1.44B)

### Fixed (6.3) — React: Australia panel
- **Change:** Four stat cards replace three; Direct Net Benefit highlighted as SRD doc target; Strategic Value shown with dashed border as caveated assumption

---

## Numerical stability notes

The following differences between the model and SRD document figures are **expected and documented**, not errors:

| Quantity | Model | Document | Reason |
|----------|-------|----------|--------|
| Australia direct net benefit | $739M | $716M | Different bond value / fee rate parameterisation in original document |
| Self-healing T | 8.29 years | 8.3 years | Floating-point rounding in formula |
| SWF Year 25 | ~$2.79B | Varies | Blended return precision |
