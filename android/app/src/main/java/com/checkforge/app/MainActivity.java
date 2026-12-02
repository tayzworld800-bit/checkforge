package com.checkforge.app;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PrintImpPlugin.class); // print bridge; pairs with PRINT IMP (Foundations of Chaos)
        super.onCreate(savedInstanceState);
    }
}
