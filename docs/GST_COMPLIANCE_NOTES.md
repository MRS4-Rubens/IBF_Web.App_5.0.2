# GST Compliance Notes — Invoice BizFolio

This is a map of application behaviour, not a filing opinion. Compare the relevant return period with the [GST portal GSTR-1 instructions](https://tutorial.gst.gov.in/userguide/returns/Creation_of_Outward_Supplies_Return_in_GSTR-1.htm) before filing. Preserve historical rules when requirements change.

## Calculation and reconciliation

1. Check the seller snapshot, recipient registration, invoice date and place of supply. See [place of supply checks](../lib/invoices/place-of-supply.ts). The software cannot determine every exception from an address alone.
2. [Calculation](../lib/gst/calculate.ts) uses integer paise, quantity in thousandths and rates in basis points. Quantity times price uses half-up rounding. Check discounts against the taxable base. For split tax the engine rounds the central component and uses the same amount for the state or territory component. For integrated tax it rounds the full amount. These can differ by a paisa. Compare line totals before document round-off.
3. Verify the document series and financial year, including the 31 March to 1 April transition. [Numbering tests](../tests/unit/invoice-number-format.test.ts) cover the format. Check the 16-character ceiling and uniqueness against the applicable version of Rule 46 ([CBIC reference edition](https://cbic-gst.gov.in/pdf/01042019-CGST-Rules-2017-Part-A-Rules.pdf#page=51)).
4. Reconcile issued invoices and eligible credit notes against the return period. Check registered recipients separately from unregistered supplies. Compare taxable value and each tax column with the exported workbook. Do not change finalized documents to force a match. Investigate differences before filing.

## GSTR-1 Outward Supply Classifications

### 1. B2C Large (B2CL) vs B2C Small (B2CS) — Effective-Dated Threshold

- **Statutory basis:** Notification No. 12/2024-Central Tax dated 10 July 2024, issued under section 164 of the CGST Act, 2017, amending clause (iii) of the Explanation to Rule 59(4)(b) of the CGST Rules, 2017.
- **GSTN advisory:** Advisory dated 3 September 2024 published on the GST Portal confirming that the enhanced reporting threshold applies to outward supplies from 1 August 2024 onwards.
- **Threshold rule:**
  - Invoices dated **on or before 2024-07-31**: an inter-State invoice to an unregistered recipient is classified as **B2CL (Table 5)** if and only if its grand total exceeds **Rs 2,50,000** (25,000,000 paise).
  - Invoices dated **on or after 2024-08-01**: an inter-State invoice to an unregistered recipient is classified as **B2CL (Table 5)** if and only if its grand total exceeds **Rs 1,00,000** (10,000,000 paise).
  - All other outward supplies to unregistered recipients (intra-State at any value, and inter-State below or equal to the threshold in force on the invoice date) are classified as **B2CS (Table 7)**.
- **Application invoice-date policy:** The threshold is evaluated strictly using the **original invoice date** (`invoices.invoice_date`), not the date on which the return is filed, not the financial year, and not the credit-note issue date. Compare amendments and late filings with the applicable portal period before submission.

### 2. Credit and Debit Notes to Unregistered Recipients (CDNUR vs B2CS)

- **Scope.** The following describes ordinary domestic credit notes supported by this report. Export, special supply and debit note treatment require separate review.
- **Invoice BizFolio implementation:**
  - `lib/actions/reports/get-gstr1-data.ts` inspects each credit note to an unregistered recipient and looks up the original invoice (`original_invoice_id` via the API-004 link).
  - If the original invoice was an inter-State invoice whose grand total strictly exceeded the B2CL threshold **in force on that original invoice's date**, the credit note is emitted into the **`cdnur`** sheet (Table 9B CDNUR) with the original invoice number and date.
  - Otherwise, the credit note is netted out of the aggregated `b2cs` bucket matching the Place of Supply and tax rate.
  - In all cases, unregistered credit notes reduce the period's total outward supplies reported on the summary sheet.
- **Voided notes:** Credit notes with `status = 'voided'` are excluded from all GSTR-1 tables.

### 3. Verification & Code Pointers

- Threshold table: `lib/gst/thresholds.ts`
- GSTR-1 aggregation: `lib/actions/reports/get-gstr1-data.ts`
- Excel workbook generation: `lib/excel/build-gstr1-report.ts`
- Unit tests: `tests/unit/gst-thresholds.test.ts`
- Integration tests: `tests/integration/comp002-gstr1-classification.test.ts`

---

## UTGST (Union Territory Goods and Services Tax) — Issue COMP-UTGST

### 1. Statutory Basis & Scope

- **Statutory basis:** UTGST Act, 2017 § 1(2) read with CGST Rules, 2017 Rule 46 (tax invoice requirements).
- **Applicability:** Intra-territory supplies where the supplier's location (seller state code) is a **Union Territory without a legislature**:
  - `04` — Chandigarh
  - `26` — Dadra and Nagar Haveli and Daman and Diu
  - `31` — Lakshadweep
  - `35` — Andaman and Nicobar Islands
  - `38` — Ladakh
- **Union Territories with a Legislature (Retain SGST):**
  - `07` — Delhi (National Capital Territory)
  - `34` — Puducherry
  - `01` — Jammu and Kashmir
  These three territories have their own legislative assemblies and have enacted their own SGST Acts; their intra-state supplies are governed by SGST, not UTGST.
- **Inter-State Supplies:** Any supply across state/UT borders (including from a UT without legislature to another state or UT) attracts Integrated Goods and Services Tax (IGST) exclusively under IGST Act § 5.

### 2. Implementation Architecture: Label-Only Transformation

- **Tax Maths Invariance:** The rate and paise amount of UTGST are exactly identical to SGST (half of the applicable GST rate for intra-state supplies). No tax maths, rounding rules, or calculation functions (`calculateInvoiceTax`) change.
- **Database Storage Model:** The database schema is preserved without alteration (`pnpm db:generate` produces 0 migrations). The existing columns `total_sgst_paise` and `sgst_paise` across `invoices`, `credit_notes`, `invoice_line_items`, and `credit_note_line_items` persist both SGST and UTGST amounts.
- **Single Source of Truth:**
  - `lib/gst/indian-states.ts` exports `UTGST_STATE_CODES` and `stateTaxLabel(stateCode: string | null | undefined): StateTaxLabel`.
  - Returns `'UTGST'` for codes in `UTGST_STATE_CODES`, otherwise defaults to `'SGST'`.
- **Document & UI Resolution:**
  - **Invoices (Templates 1–4):** Evaluated from the frozen seller snapshot `businessStateCode` (`seller.stateCode`).
  - **Credit Notes (Print View):** Evaluated from `biz.state_code`.
  - **Forms (Invoice Form & Credit Note Form):** Display dynamic labels `CGST + ${taxLabel}` and `{taxLabel}` based on the business profile or original invoice state.
  - **Reports & Excel Exports:** Use neutral `'SGST/UTGST'` column headers and summary titles to correctly aggregate records across diverse state and UT profiles.




## Regression checklist

For each threshold date test one paisa below, exactly equal and one paisa above. Equality stays in the small category for an otherwise eligible unregistered interstate invoice. Also check an intrastate transaction, a registered buyer, an original invoice across the date change, a voided note and a territory label. Run the linked unit and integration tests and compare the exported sheets with the portal for the filing period. Record any difference before changing code.
