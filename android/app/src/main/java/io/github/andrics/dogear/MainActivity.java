package io.github.andrics.dogear;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(VideosPlugin.class);
        registerPlugin(DeepLPlugin.class);
        registerPlugin(UpdatesPlugin.class);
        registerPlugin(NotificationsPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
