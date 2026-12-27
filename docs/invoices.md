# Invoices

[Documentation home](README.md) · [Glossary](GLOSSARY.md)

## 1. Purpose and when to use it

The **Invoices** tab turns recorded sessions into an invoice for a client or an internal team. Use it to charge recorded AI usage back to a project.

## 2. How it works under the hood

- `hooks/bandana-invoices.js` holds the profiles, line items, money rules and the page layout. The form is `hooks/band/invoices.ts`.
- Amounts are whole cents. Each line is rounded once, then summed, discounted and taxed.
- Profiles, customers and invoices are saved in `<config>/invoices/`, never in your repository.
- Text you type is escaped, so it cannot run as code in the page or the export.
- Logos are accepted by file content. The start of the file must match PNG, JPEG or WebP, up to 1 MB.
- An invoice is `draft`, `issued`, `paid` or `void`.

## 3. How to use it

1. Open the **Dashboard**, then **Invoices**.
2. Pick the project, the period and the grouping (model, session, agent or day).
3. Choose what to do with unpriced sessions: leave them out, count them as zero, or use your own rate.
4. Fill in your business and the customer. Save the customer for next time.
5. Set currency, markup, discount and tax. The preview updates as you type.
6. `Save Draft` or `Issue`, then `Print / PDF`, `Download HTML`, `Export CSV` or `Save JSON`.

## 4. Functional test results and measured effectiveness

| Check | Result |
|:-|:-|
| Preview follows the project filter | Pass: $157.35 for all projects, $84.00 for one |
| Customer profile saved and used | Pass |
| HTML in a company name | Escaped |
| GIF renamed to PNG, and an SVG logo | Refused (400) |
| A file holding only the 4 opening bytes of a PNG | **Partial: accepted as a logo** |
| Server token in HTML, CSV or JSON exports | None |
| Key from the session ledger in exports | None |
| A key you type into the notes field | **Partial: appears in the export as typed** (documented design) |

## 5. Limits, edge cases and when not to use it

- Amounts come from list-price estimates. They are not a vendor bill, and the invoice says so.
- The logo check reads the first bytes only, so a broken image can pass and show as a blank logo.
- Form text is not redacted. Read an invoice before you send it.
- Exchange rates and tax rates are the ones you type. Nothing looks them up.
- It is not accounting software. Have your accountant confirm the tax rules.
