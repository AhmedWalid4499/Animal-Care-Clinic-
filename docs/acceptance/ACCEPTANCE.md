# Acceptance run

Run 2026-12-17 17:26 UTC by `scripts/acceptance.mjs` against the desktop build (Electron on Linux, same code as the Windows exe). 32/32 checks passed.

| Check | Scope reference | Result | Evidence |
|---|---|---|---|
| Test database at the scope size (screen 1: 500 pets) | size | Pass | 500 pets, 305 owners, 1971 visits, 496 vaccinations, 248 invoices, 29 appointments |
| Dashboard loads in under 1 s with 500 pets | S1-load | Pass | sign-in → dashboard 234 ms (includes password check); dashboard re-open 99 / 71 / 70 ms; 25 due-vaccination rows on screen |
| Quick search returns on the 3rd keystroke | S1-search | Pass | "Moh" 14 ms, 16 hits; "Lun" 17 ms, 16 hits; "011" 31 ms, 16 hits; "مشم" 19 ms, 16 hits |
| Excel export in one click: one sheet per table, every row | S8-export-xlsx | Pass | clinic-export-2026-12-17.xlsx written with no dialog; 35 sheets; row counts match the database for all 35 tables |
| CSV export in one click: one file per table | S7.6-export-csv | Pass | clinic-export-2026-12-17-csv.zip holds 35 CSV files; row counts match |
| Backup restore tested once | S7.7-restore | Pass | owners: backup 305 → after adding one 306 → after restore 305; the added owner is gone from the list |
| Spreadsheet template matches import/TEMPLATE.md | S4-template | Pass | 17 columns |
| Imported data matches the spreadsheet row count | S7.9-import | Pass | 73 sheet rows = 61 pets + 10 owner-only rows + 2 skipped rows (reported by row number); 41 new owners, 1 row merged into an existing owner by phone. App said: "Imported 41 owners and 61 pets. Skipped 2 rows." |
| Import reads the new species Hamster and Turtle (English or Arabic) | S7.9-species | Pass | Imported 28b=HAMSTER, Imported 29b=TURTLE |
| Import reads the eye colour (code, English or Arabic) and notes one it does not know | S7.9-eye | Pass | imported eye colours {"BLUE":10,"DARK_BROWN":10,"GREEN":10}; "purple" left empty: true, listed after the import: true |
| A5 receipt prints on one A5 page | S7.5-receipt | Pass | receipt-A5.pdf: 1 page, 420×596 pt (A5 = 420×595 pt) |
| Pet summary prints / saves as PDF | S4-summary | Pass | pet-summary-A5.pdf: 2 page(s), 420×596 pt |
| A past prescription reprints on one A5 page, with the clinic QR at the bottom left | rx-print | Pass | prescription-A5.pdf: 1 page, 420×596 pt; clinic QR: 1 |
| A lab report prints on one A5 page with the customer ID | lab-print | Pass | lab-report-A5.pdf: 1 page, 420×596 pt |
| The X-ray request (every view in the menu) prints on one A5 page | xray-print | Pass | xray-request-A5.pdf: 1 page, 420×596 pt |
| The pet health record booklet prints on both sides of one A4 sheet (landscape) with a sticker box per vaccination | health-record | Pass | health-record-A4.pdf: 2 pages, 842×595 pt; 15 sticker boxes |
| The lab request (the clinic's whole test list) prints on one A4 page | lab-request-print | Pass | lab-request-A4.pdf: 1 page, 596×843 pt |
| The case report prints on A4 with the owner, the history and the diagnoses | case-report | Pass | case-report-A4.pdf: 2 page(s), 596×843 pt |
| The blank clinical report prints on two pages, on A5 and on A4, with the pet's details or fully blank | blank-report | Pass | with the pet (name on the form: yes): A5 2 pages, A4 2 pages; fully blank: A5 2 pages, A4 2 pages |
| "Save As PDF" on the receipt saves it named after the client, pet and document | S7.5-save-pdf | Pass | suggested "Karim Adel - Rocky - Receipt INV-2026-0002.pdf" (expected "Karim Adel - Rocky - Receipt INV-2026-0002.pdf"), 137890 bytes, 420×596 pt (a5) |
| "Save As PDF" on the pet summary saves it named after the client, pet and document | S4-save-pdf | Pass | suggested "Mona Hassan - Luna - Patient summary.pdf" (expected "Mona Hassan - Luna - Patient summary.pdf"), 152572 bytes, 420×596 pt (a5) |
| "Save As PDF" on the case report saves it named after the client, pet and document | case-report-save-pdf | Pass | suggested "Mona Hassan - Luna - Medical case report.pdf" (expected "Mona Hassan - Luna - Medical case report.pdf"), 147148 bytes, 596×843 pt (a4) |
| "Save As PDF" on the health record saves it named after the client, pet and document | health-record-save-pdf | Pass | suggested "Mona Hassan - Luna - Pet Health Record.pdf" (expected "Mona Hassan - Luna - Pet Health Record.pdf"), 222369 bytes, 842×595 pt (a4land) |
| "Save As PDF" on the prescription saves it named after the client, pet and document | rx-save-pdf | Pass | suggested "Mona Hassan - Luna - Prescription 20 Jul 2026.pdf" (expected /^Mona Hassan - Luna - Prescription \d{1,2} \w{3} \d{4}\.pdf$/), 137316 bytes, 420×596 pt (a5) |
| Arabic right-to-left on every screen, laptop and phone width | RTL | Pass | 48 screens × 2 widths: dir=rtl, Arabic labels, no sideways scrolling (screenshots in rtl/) |
| Updating gives every existing owner a customer ID, all different | upgrade-codes | Pass | owners without an ID: 0; 346 different IDs for 346 owners |
| Updating from version 0.1 turns the Vet into an Admin and keeps every user | upgrade-roles | Pass | schema 29 (working hours and videos added: yes); roles now ADMIN×1, ASSISTANT×1; the former Vet still has Settings: yes |
| Updating an older install adds the clinic logo and details | upgrade | Pass | 0.1-style database (no logo, phone, address) reopened: logo on login shown, in the sidebar shown; stored logo data:image/png;base64,…; phone 01227007428; address 23 Montasser St, Al Huwaiteyah, Agouza, Giza Governorate 3753701; receipt footer "Where pets are people · شكراً لثقتكم" |
| A logo saved as a broken install-folder link is repaired | upgrade-link | Pass | stored logo now data:image/png;base64,…; image drawn in the sidebar |
| The upgrade runs once and respects a removed logo | upgrade-once | Pass | logo removed after the upgrade is still removed on the next start (logo_url = null) |
| Data survives closing and reopening the app | persist | Pass | 346 owners / 561 pets / 248 invoices before and after |
| Automatic daily backup copy exists | S7.7-daily | Pass | clinic-2026-12-17.sqlite in data\backups (taken when the app is first opened each day; last 14 kept) |
