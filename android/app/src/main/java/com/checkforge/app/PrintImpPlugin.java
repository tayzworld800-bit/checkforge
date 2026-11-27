package com.checkforge.app;

// THE PRINT IMP — a Khaotic Neural collaboration.
// CheckForge's Android printer bridge. Same JS name and methods as the iOS
// CheckPrinter plugin, so every check PDF (already shifted and scaled by the
// saved calibration) goes straight to Android's print system at 100% actual
// size: US Letter, portrait, no margins, no fit-to-page.

import android.content.Context;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintJob;
import android.print.PrintManager;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

@CapacitorPlugin(name = "CheckPrinter")
public class PrintImpPlugin extends Plugin {

    public static final String DISPLAY_NAME = "THE PRINT IMP — a Khaotic Neural collaboration";

    /** Tells the web app what this bridge can do. */
    @PluginMethod
    public void getInfo(PluginCall call) {
        JSObject r = new JSObject();
        r.put("name", DISPLAY_NAME);
        r.put("platform", "android");
        r.put("canPickPrinter", false); // Android chooses the printer inside its print dialog
        r.put("actualSize", true);
        call.resolve(r);
    }

    /** Android doesn't let apps pick a printer outside the print dialog. */
    @PluginMethod
    public void pickPrinter(PluginCall call) {
        call.unavailable("On Android, choose your printer in the print dialog.");
    }

    /** Prints base64 PDF data at actual size (no scaling, no margins) on US Letter. */
    @PluginMethod
    public void printPDF(PluginCall call) {
        String b64 = call.getString("data");
        if (b64 == null || b64.isEmpty()) { call.reject("missing data"); return; }
        final byte[] pdf;
        try { pdf = Base64.decode(b64, Base64.DEFAULT); }
        catch (IllegalArgumentException e) { call.reject("invalid PDF data"); return; }
        final String jobName = call.getString("jobName", "CheckForge checks");
        final boolean color = Boolean.TRUE.equals(call.getBoolean("color", true));

        getActivity().runOnUiThread(() -> {
            PrintManager pm = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
            if (pm == null) { call.reject("Printing isn't available on this device"); return; }

            PrintAttributes attrs = new PrintAttributes.Builder()
                .setMediaSize(PrintAttributes.MediaSize.NA_LETTER.asPortrait())
                .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                .setColorMode(color ? PrintAttributes.COLOR_MODE_COLOR : PrintAttributes.COLOR_MODE_MONOCHROME)
                .setResolution(new PrintAttributes.Resolution("cf600", "600 dpi", 600, 600))
                .build();

            try {
                PrintJob job = pm.print(jobName, new PdfAdapter(pdf, jobName), attrs);
                JSObject r = new JSObject();
                r.put("printed", job != null);
                r.put("by", DISPLAY_NAME);
                call.resolve(r);
            } catch (Exception e) {
                call.reject("Couldn't start printing: " + e.getMessage());
            }
        });
    }

    /** Hands the finished PDF to the print system unchanged, so pages keep their exact size. */
    private static class PdfAdapter extends PrintDocumentAdapter {
        private final byte[] pdf;
        private final String name;
        PdfAdapter(byte[] pdf, String name) { this.pdf = pdf; this.name = name; }

        @Override
        public void onLayout(PrintAttributes oldAttrs, PrintAttributes newAttrs, CancellationSignal cancel,
                             LayoutResultCallback cb, Bundle extras) {
            if (cancel.isCanceled()) { cb.onLayoutCancelled(); return; }
            String file = name.toLowerCase().endsWith(".pdf") ? name : name + ".pdf";
            PrintDocumentInfo info = new PrintDocumentInfo.Builder(file)
                .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
                .setPageCount(PrintDocumentInfo.PAGE_COUNT_UNKNOWN)
                .build();
            cb.onLayoutFinished(info, !newAttrs.equals(oldAttrs));
        }

        @Override
        public void onWrite(PageRange[] pages, ParcelFileDescriptor dest, CancellationSignal cancel,
                            WriteResultCallback cb) {
            try (OutputStream out = new FileOutputStream(dest.getFileDescriptor())) {
                if (cancel.isCanceled()) { cb.onWriteCancelled(); return; }
                out.write(pdf);
                cb.onWriteFinished(new PageRange[]{ PageRange.ALL_PAGES });
            } catch (IOException e) {
                cb.onWriteFailed(e.getMessage());
            }
        }
    }
}
