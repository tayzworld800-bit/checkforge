# Main flows (CheckForge)

## Dashboard loads
- Start: index.html (#dashboard)
- Expect: "Dashboard" heading, KPI cards, recent checks

## Navigation
- Steps: click every sidebar entry (Accounts, Write a check, ACH payments, Check register, Check designs, Scan a check, Transactions, Invoices, Vendors & customers, Reports, Tax center, AI tax assistant, Printer setup, Data & backup, About)
- Expect: each view renders its heading, no console errors

## Write and print a check
- Start: #write; fill payee + amount; click Print
- Expect: PDF download, toast "Check #… saved to register and books"

## Add account
- Start: #accounts; Quick add "Checking"
- Expect: account dialog opens; save adds a card

## New check design
- Start: #templates; New design -> designer opens

## ACH
- Start: #ach; "Pay someone" opens payment dialog

## AI tax assistant
- Start: #assistant; ask a question; reply appears

## Data
- Start: #data; Download backup works

# Requested change checks (Free vs Pro)
- New "Plans" / Upgrade page with Free vs Pro, $9.99/mo and $79.99/yr (save 33%)
- Free: ad slot visible on dashboard/register/transactions/reports etc.; NOT on write/ach/designer/printer/scan
- Free limits: 1 checking account, 20 checks per month, 3 custom designs, ACH locked, AI 5 questions/month, AI categorize Pro
- Hitting a limit shows an upgrade dialog
- After upgrade (test mode): ads disappear, limits removed, "Pro" badge in sidebar
- Server enforces AI limits and stores plan

## Designer workspace (updated)
- Templates → Edit: check paper ~784px wide at Fit; "Bigger workspace" hides the menu (~1044px). Zoom up to 200%.
- Right panel tabs: Properties | Elements. Clicking an element on the check switches to Properties.
- Thin elements (lines, MICR) have an 18px minimum grab area; drag to move, handle to resize.

## Navigation
- Header back arrow returns to the previous screen; Android hardware back does the same (exits at root).

## Printing
- Write → Print: records the check, then opens the browser print dialog. If printing is blocked (embedded preview), a toast appears and the PDF downloads instead.
- Android: PDFs go to THE PRINT IMP (CheckPrinter plugin) → system print at 100% scale, no margins.
