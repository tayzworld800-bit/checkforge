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

## Designer edit mode (Dec 2026)
- Elements can't move until "Edit elements" is on. A see-through panel lists every element; pick one, and only that one can be dragged or moved with the arrow pad, step size, X/Y, lock, hide, duplicate, delete. On phones the panel is a bottom sheet and the check scrolls up above it.

## Camera scan
- "Scan with camera" opens a full-screen camera with a check-shaped frame. It finds the check, waits until it is steady, takes the picture by itself, crops it, saves it under Saved scans (max 8), then detects fields. Upload stays as a fallback.
- 11 check elements: name & address, check number, date, payee, amount box, amount in words, bank name, fractional routing number, memo, signature, MICR line.

## Owner access
- Plans & Pro → Owner access → code from the OWNER_CODE server setting unlocks every tier (owner ranks above all tiers). Wrong codes are limited to 5 per 15 minutes. "Turn off owner access" returns to Free.
- Plans are ranked tiers (TIERS in server.py and www/js/plan.js; FEATURE_TIER maps features), so a higher tier can be added later.

## Iteration 2 (designer + scanner)
- Designer: smart pink alignment guides while dragging (snap to other elements' edges/centers, check center, 1/4" margins; hold Alt to skip). "Center" button in the panel. Phone panel keeps "Done with this item" pinned.
- Scanner: printed lines and the amount box are found from the image itself (works even when the text reader misses labels), so date, payee, amount, words, memo and signature line up to the real lines. Outlines of every found field are drawn on the scan; hovering/tapping a row highlights it. Camera now warns about low light, glare and a tilted phone.

## Footer
- Every page ends with the Foundations of Chaos logo footer ("Designed & developed by", logo, copyright with current year). Hidden when printing.
