package com.checkforge.app;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PrintImpPlugin.class); // THE PRINT IMP — a Khaotic Neural collaboration
        super.onCreate(savedInstanceState);
    }
}
