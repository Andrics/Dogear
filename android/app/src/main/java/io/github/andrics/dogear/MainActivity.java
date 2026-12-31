package io.github.andrics.dogear;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import io.github.andrics.dogear.listening.ListeningPlugin;
import io.github.andrics.dogear.youtube.YouTubePlugin;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(VideosPlugin.class);
        registerPlugin(FilesPlugin.class);
        registerPlugin(DeepLPlugin.class);
        registerPlugin(UpdatesPlugin.class);
        registerPlugin(NotificationsPlugin.class);
        registerPlugin(YouTubePlugin.class);
        registerPlugin(ListeningPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
