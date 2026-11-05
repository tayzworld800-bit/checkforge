// CheckForge native bridge: lets the app learn the exact AirPrint printer the user picked
// (browsers can't expose this), and print a PDF at 100% scale with no "fit to page".
// Add to the Xcode project (App/App/) after `npx cap add ios`, then register in
// MainViewController or via the CAP_PLUGIN macro file below.
import Foundation
import Capacitor
import UIKit

@objc(CheckPrinterPlugin)
public class CheckPrinterPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "CheckPrinterPlugin"
    public let jsName = "CheckPrinter"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pickPrinter", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "printPDF", returnType: CAPPluginReturnPromise),
    ]
    private var selected: UIPrinter?

    /// Shows the AirPrint picker and returns { name, url, makeAndModel, location }.
    @objc func pickPrinter(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let picker = UIPrinterPickerController(initiallySelectedPrinter: self.selected)
            let done: UIPrinterPickerController.CompletionHandler = { ctl, ok, _ in
                guard ok, let p = ctl.selectedPrinter else { call.reject("cancelled"); return }
                self.selected = p
                p.contactPrinter { _ in
                    call.resolve(["name": p.displayName, "url": p.url.absoluteString,
                                  "makeAndModel": p.makeAndModel ?? "", "location": p.displayLocation ?? "",
                                  "supportsColor": p.supportedJobTypes.contains(.color)])
                }
            }
            if UIDevice.current.userInterfaceIdiom == .pad, let v = self.bridge?.viewController?.view {
                picker.present(from: CGRect(x: v.bounds.midX, y: 80, width: 1, height: 1), in: v, animated: true, completionHandler: done)
            } else { picker.present(animated: true, completionHandler: done) }
        }
    }

    /// Prints base64 PDF data at actual size (no scaling) to the selected printer.
    @objc func printPDF(_ call: CAPPluginCall) {
        guard let b64 = call.getString("data"), let data = Data(base64Encoded: b64) else { call.reject("missing data"); return }
        DispatchQueue.main.async {
            let info = UIPrintInfo(dictionary: nil)
            info.outputType = call.getBool("color", true) ? .general : .grayscale
            info.jobName = call.getString("jobName", "CheckForge checks")
            let ctl = UIPrintInteractionController.shared
            ctl.printInfo = info
            ctl.printingItem = data          // PDF data prints at its native size
            ctl.showsPaperSelectionForLoadedPapers = false
            let finish: UIPrintInteractionController.CompletionHandler = { _, completed, err in
                if let err = err { call.reject(err.localizedDescription) } else { call.resolve(["printed": completed]) }
            }
            if let p = self.selected { ctl.print(to: p, completionHandler: finish) } else { ctl.present(animated: true, completionHandler: finish) }
        }
    }
}
