# CheckForge — shipping to the App Store

CheckForge is a web app in `www/` and a small API in `server.py`. It is wrapped as a native iPhone and iPad app (and Android) with Capacitor. You need a Mac to do this.

## 1. What you need
- An Apple Developer Program membership: $99/year, at https://developer.apple.com/programs/
- A Mac with the current Xcode from the Mac App Store, plus Node 20+ and CocoaPods (`sudo gem install cocoapods`).
- A hosted backend for sync and AI. Deploy `server.py` (FastAPI) to Render, Fly.io or Railway, then set `window.CF_API` in `www/index.html` to its HTTPS URL.

## 2. Build the iOS project
```bash
npm install
npx cap add ios          # creates ios/App
npx cap sync ios
```
1. Copy `native/ios-plugin/CheckPrinterPlugin.swift` into `ios/App/App/` and add it to the App target in Xcode. Capacitor 7 auto-registers `CAPBridgedPlugin` classes. On older versions, register it in a custom `MainViewController`.
2. Add these entries to `ios/App/App/Info.plist`:
   - `NSCameraUsageDescription`: "CheckForge uses the camera to scan checks into templates."
   - `NSPhotoLibraryUsageDescription`: "Choose a check or logo image to import."
   - `NSLocalNetworkUsageDescription`: "Find AirPrint printers on your network."
3. Run `npx cap open ios`. In Xcode, set the Team, the bundle ID `com.checkforge.app`, the version and build number, and a 1024×1024 app icon. Then use Product → Archive → Distribute App → App Store Connect.

### Native features included
- **Printer detection:** the `CheckPrinter.pickPrinter()` bridge shows the AirPrint picker and returns the printer's real make and model. The Printer setup screen uses this to classify the printer (inkjet, laser or MICR) and load the matching calibration profile.
- **Exact-size printing:** `CheckPrinter.printPDF()` sends the calibrated PDF to the printer at 100%, with no "fit to page" scaling. `downloadBlob()` routes PDFs there automatically in the native build.
- **Offline storage:** `@capacitor/preferences` is detected in `state.js`, so the workspace is saved on the device as well as synced to the server.

## 3. App Store Connect
1. Create the app at https://appstoreconnect.apple.com and choose the Finance or Business category.
2. **Privacy labels:** you collect financial info (transactions), contact info (payee names and addresses) and user content (check images). Mark it as linked to the user, used for app functionality and not used for tracking. Publish a privacy policy URL.
3. **Review notes:** explain that checks are printed only for the user's own accounts, and that the AI features are for informational purposes only and are not tax advice. Give the reviewer a demo login if you add accounts.
4. **Subscriptions:** if you charge for the app, digital features must be sold through In-App Purchase (StoreKit / RevenueCat). Use Stripe only on the web version.
5. Add screenshots for a 6.9" iPhone and a 13" iPad.

## 4. Before you sell it
- **MICR font license:** the bundled GnuMICR font is GPL, and its author asks that it not be embedded in proprietary apps. Before you charge money, license a commercial E-13B font and replace `www/fonts/GnuMICR.ttf`. Options include IDAutomation, Morovia and Troy.
- **Bank acceptance:** checks only process reliably when printed with MICR toner or ink on check security stock that meets ANSI X9.100-160. Tell users this inside the app (it already appears on the Printer setup screen).
- **Tax content:** keep the "not tax advice" disclaimers. Review the thresholds in `ledger.js` and in the system prompt in `server.py` every January.
- **Security:** add real user accounts (for example Sign in with Apple and email) before launch. The demo API keys data to an anonymous visitor ID.

## Android
Run `npx cap add android && npx cap open android`. Build a signed AAB in Android Studio and upload it to Google Play Console (one-time $25 fee).

## ACH payments (pay vendors, collect from customers)

How it works today: CheckForge builds a Nacha-format bank file (validated before download). The user uploads it to their bank's ACH / cash-management portal. No third-party provider is needed.

Before a user can send a real file:
1. Their bank must approve them for ACH origination (they sign an ACH Origination Agreement).
2. The bank provides the Company ID, Immediate Origin/Destination and ODFI routing values, entered under ACH payments > ACH settings. Demo values are preloaded and flagged.

Built-in safeguards (aligned with the 2026 Nacha fraud-monitoring rules):
- Blocks: missing or invalid routing numbers, debits without customer authorization, non-banking days (Fed holidays included), past dates, same-day limit, and bank details that were previously returned.
- Verify-by-phone checkboxes: new bank details, details changed in the last 30 days, unusually large amounts, possible duplicates.
- $0 prenote option that holds the real payment for 3 banking days.
- Printable debit authorization forms, return recording with R-codes (R01–R85), and a file report with a second-person approval line.

Before App Store launch:
- Encrypt bank account numbers at rest (or store only a provider token) and sync them only over TLS.
- Optional one-tap sending: connect a provider (Moov, Dwolla or Stripe ACH). This requires the business's own provider account and API key, plus that provider's KYC/KYB onboarding.
