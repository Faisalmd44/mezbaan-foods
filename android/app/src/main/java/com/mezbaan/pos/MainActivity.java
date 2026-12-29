package com.mezbaan.pos;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(BluetoothSppPlugin.class);
        registerPlugin(BackupPlugin.class);
        registerPlugin(ShareImagePlugin.class);
        registerPlugin(SqlitePlugin.class);
        registerPlugin(SpeechPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
